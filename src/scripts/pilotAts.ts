/**
 * ПИЛОТ международного сбора (без показа на сайте): карьерные страницы компаний
 * на Greenhouse / Lever / Ashby и удалённые вакансии Himalayas.
 *
 * Что делает:
 *   1. По списку компаний (src/data/sources/ats-companies.txt, по одному slug в строке) находит,
 *      у кого открыта публичная страница вакансий на каждом из трёх ATS.
 *      Найденное кэшируется в tmp/ats-boards.json, повторно не проверяется.
 *   2. Забирает вакансии этих компаний и Himalayas по поисковым запросам.
 *   3. Оставляет только наши 8 профессий (по названию, на английском).
 *   4. Считает годовую зарплату в USD по вилке, валюте и периоду (salaryPeriod.ts),
 *      страну, уровень по названию.
 *   5. По умолчанию пишет результат в локальный файл tmp/pilot-<дата>.json.
 *      В копилку (Supabase, таблица vacancies) — ТОЛЬКО с флагом --write.
 *
 * Публичные API, ключи не нужны:
 *   Greenhouse  https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true&pay_transparency=true
 *   Lever       https://api.lever.co/v0/postings/{slug}?mode=json
 *   Ashby       https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true
 *   Himalayas   https://himalayas.app/jobs/api/search?q=…&page=N
 *
 * Запуск:
 *   npx tsx src/scripts/pilotAts.ts            # прогон в локальный файл
 *   npx tsx src/scripts/pilotAts.ts --write    # + upsert в копилку
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal()

import * as fs from 'fs'
import * as path from 'path'
import { salaryUsdFor, annualUsd, midpoint, detectPeriod, type Period } from '../lib/calc/salaryPoint'
import { toUsd } from '../lib/fx'
import { gradeBandFromText } from '../lib/calc/gradeBands'
import type { RawVacancy, SourceName } from '../lib/sources/types'

const TMP = path.join(process.cwd(), 'tmp')
// Список компаний — в репозитории (tmp/ не в git, на GitHub Actions его нет).
const COMPANIES_FILE = path.join(process.cwd(), 'src', 'data', 'sources', 'ats-companies.txt')
const UA = 'Mozilla/5.0 (compatible; salary-research-pilot/0.1)'
const CONC = 8

// ── Профессии по названию (английский рынок) ──────────────────────────────────
// Управленцев (Head / Director / VP / Chief) и стажёров не берём — как и в СНГ.
const EXCLUDE = /\b(head|director|vp|vice president|chief|intern|internship|werkstudent)\b/i
const PROFESSIONS: Array<[string, RegExp]> = [
  ['UX-редактор', /\bux[\s-]?(writer|writing|copy)|content design(er)?\b|\bmicrocopy/i],
  ['Технический писатель', /tech(nical)?\s*writer|documentation (engineer|specialist|writer)|\bdocs writer/i],
  ['SEO-специалист', /\bseo\b(?![\s-]*(copy|writer|content writer))|link\s*build|organic search|search engine optim/i],
  ['Таргетолог', /media\s*buy|\bppc\b|performance[\s-]*market|paid (social|media|search|acquisition|ads)|user acquisition|\bsem\b|google ads|meta ads|facebook ads/i],
  ['Контент-маркетолог', /content[\s-]*(market|strateg)/i],
  ['SMM-специалист', /\bsmm\b|social media|community manager|social content|tiktok/i],
  ['Редактор', /\beditor\b|editorial/i],
  ['Копирайтер', /copywrit|\bwriter\b|ghostwrit|scriptwrit/i],
]
function professionOf(title: string): string | null {
  if (!title || EXCLUDE.test(title)) return null
  for (const [p, re] of PROFESSIONS) if (re.test(title)) return p
  return null
}

// ── Страна по строке локации ──────────────────────────────────────────────────
const US_STATES = 'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' ')
const CA_PROV = 'ON QC BC AB MB SK NS NB NL PE'.split(' ')
const COUNTRY_WORDS: Array<[RegExp, string]> = [
  [/united states|\busa\b|\bu\.s\.|\bus\b(?!d)|america|new york|san francisco|los angeles|seattle|chicago|boston|austin|denver|atlanta|miami/i, 'US'],
  [/united kingdom|\buk\b|england|scotland|wales|london|manchester|edinburgh|bristol/i, 'GB'],
  [/canada|toronto|vancouver|montreal|ottawa|calgary/i, 'CA'],
  [/ireland|dublin/i, 'IE'], [/germany|deutschland|berlin|munich|münchen|hamburg|frankfurt|cologne/i, 'DE'],
  [/france|paris|lyon/i, 'FR'], [/netherlands|amsterdam|rotterdam|utrecht/i, 'NL'], [/spain|madrid|barcelona|valencia/i, 'ES'],
  [/portugal|lisbon|porto/i, 'PT'], [/italy|milan|rome/i, 'IT'], [/poland|warsaw|krakow|kraków|wroclaw/i, 'PL'],
  [/sweden|stockholm/i, 'SE'], [/denmark|copenhagen/i, 'DK'], [/norway|oslo/i, 'NO'], [/finland|helsinki/i, 'FI'],
  [/switzerland|zurich|zürich|geneva/i, 'CH'], [/austria|vienna/i, 'AT'], [/belgium|brussels/i, 'BE'],
  [/czech|prague/i, 'CZ'], [/romania|bucharest/i, 'RO'], [/greece|athens/i, 'GR'], [/estonia|tallinn/i, 'EE'],
  [/lithuania|vilnius/i, 'LT'], [/latvia|riga/i, 'LV'], [/israel|tel aviv/i, 'IL'], [/australia|sydney|melbourne/i, 'AU'],
  [/new zealand|auckland/i, 'NZ'], [/singapore/i, 'SG'], [/india|bangalore|bengaluru|mumbai|delhi|hyderabad|pune/i, 'IN'],
  [/japan|tokyo/i, 'JP'], [/brazil|são paulo|sao paulo/i, 'BR'], [/mexico|ciudad de méxico/i, 'MX'], [/argentina|buenos aires/i, 'AR'],
  [/colombia|bogot/i, 'CO'], [/philippines|manila/i, 'PH'], [/south africa|cape town|johannesburg/i, 'ZA'],
  [/united arab emirates|\buae\b|dubai|abu dhabi/i, 'AE'], [/turkey|istanbul/i, 'TR'], [/cyprus|limassol/i, 'CY'],
]
const ISO3: Record<string, string> = { USA: 'US', GBR: 'GB', CAN: 'CA', DEU: 'DE', FRA: 'FR', NLD: 'NL', ESP: 'ES', IRL: 'IE', AUS: 'AU', POL: 'PL', IND: 'IN', SGP: 'SG', ISR: 'IL', BRA: 'BR', MEX: 'MX', PRT: 'PT', ITA: 'IT', SWE: 'SE', CHE: 'CH', JPN: 'JP' }
export function countryOf(loc: string | null | undefined): string | null {
  if (!loc) return null
  const s = loc.trim()
  if (/^(SF|NYC|LA)$/i.test(s)) return 'US'
  if (/^[A-Z]{2}$/.test(s)) return s
  if (ISO3[s.toUpperCase()]) return ISO3[s.toUpperCase()]
  const st = s.match(/,\s*([A-Z]{2})\b/)
  if (st && US_STATES.includes(st[1])) return 'US'
  if (st && CA_PROV.includes(st[1])) return 'CA'
  for (const [re, c] of COUNTRY_WORDS) if (re.test(s)) return c
  return null
}
const isRemote = (s: string | null | undefined) => /remote|anywhere|distributed/i.test(s ?? '')

const stripHtml = (h: string) =>
  h.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()

async function getJson(url: string): Promise<{ status: number; data: any }> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': UA } })
      if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 2000 * (i + 1))); continue }
      return { status: r.status, data: r.ok ? await r.json() : null }
    } catch {
      await new Promise((ok) => setTimeout(ok, 1000))
    }
  }
  return { status: 0, data: null }
}

async function pool<T, R>(items: T[], fn: (x: T) => Promise<R>, conc = CONC): Promise<R[]> {
  const out: R[] = []
  let i = 0
  await Promise.all(Array.from({ length: conc }, async () => {
    while (i < items.length) { const x = items[i++]; out.push(await fn(x)) }
  }))
  return out
}

interface Made {
  source: SourceName
  id: string
  title: string
  employer: string | null
  min: number | null
  max: number | null
  currency: string | null
  period: string | null
  location: string | null
  country: string | null
  remote: boolean
  text: string
  url: string | null
  postedAt: string | null
  seniority?: string | null
  tags?: string[]
}

// Счётчики отсева и расхождений периода (для отчёта).
export const stats = { noCountry: 0, noEmployer: 0, periodMismatch: 0, periodChecked: 0 }

function normPeriod(p: string | null): Period | null {
  const t = (p ?? '').toLowerCase()
  if (/year|annual/.test(t)) return 'year'
  if (/month/.test(t)) return 'month'
  if (/day|daily/.test(t)) return 'day'
  if (/hour/.test(t)) return 'hour'
  return null // неделя и прочее — не считаем
}

function toRaw(m: Made): RawVacancy | null {
  const profession = professionOf(m.title)
  if (!profession) return null
  // Страна и работодатель обязательны: без них вакансия в пилот не идёт.
  if (!m.country) { stats.noCountry++; return null }
  const employer = m.employer?.trim() || null
  if (!employer) { stats.noEmployer++; return null }
  const salary = { from: m.min, to: m.max, currency: (m.currency ?? 'USD').toUpperCase() }
  // Годовая сумма в USD. Если источник сам указал период (Lever, Ashby, Himalayas),
  // верим ему: определение по величине суммы ломается на низких зарплатах
  // (600 $ в месяц на Филиппинах выглядит как дневная ставка → 156 000 $ в год).
  // Периода нет (Greenhouse) — salaryUsdFor, период по сумме.
  const period = normPeriod(m.period)
  const mid = midpoint(salary)
  const usdMid = mid === null ? null : toUsd(mid, salary.currency)
  // Явный период источника важнее угадывания (salaryPoint.annualUsd); без периода — salaryUsdFor.
  const salaryUsd = period ? annualUsd(salary, period) : salaryUsdFor('international', salary, null)
  if (period && usdMid !== null) {
    stats.periodChecked++
    const det = detectPeriod(usdMid)
    if (det !== null && det !== period) stats.periodMismatch++
  }
  const d = m.postedAt ? new Date(m.postedAt) : null
  return {
    source: m.source,
    sourceId: m.id,
    profession,
    professionRaw: m.title,
    title: m.title,
    employer,
    salary: salary as RawVacancy['salary'],
    location: { city: null, country: m.country, remote: m.remote },
    skills: m.tags ?? [],
    text: m.text.slice(0, 20000),
    url: m.url,
    postedAt: d && !isNaN(d.getTime()) ? d : null,
    fetchedAt: new Date(),
    salaryUsd,
    market: 'international',
    grade: m.seniority ?? gradeBandFromText(m.title),
  }
}

// ── Greenhouse ────────────────────────────────────────────────────────────────
async function greenhouse(slug: string): Promise<Made[]> {
  const { data } = await getJson(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true&pay_transparency=true`)
  return (data?.jobs ?? []).map((j: any): Made => {
    const pay = (j.pay_input_ranges ?? [])[0]
    const loc = j.location?.name ?? null
    return {
      source: 'greenhouse', id: `${slug}:${j.id}`, title: j.title ?? '', employer: j.company_name ?? slug,
      min: pay ? pay.min_cents / 100 : null, max: pay ? pay.max_cents / 100 : null, currency: pay?.currency_type ?? null,
      period: null, location: loc, country: countryOf(loc), remote: isRemote(loc),
      text: stripHtml(j.content ?? ''), url: j.absolute_url ?? null, postedAt: j.first_published ?? j.updated_at ?? null,
    }
  })
}

// ── Lever ─────────────────────────────────────────────────────────────────────
const LEVER_INTERVAL: Record<string, string> = { 'per-year-salary': 'year', 'per-month-salary': 'month', 'per-hour-wage': 'hour', 'per-day-wage': 'day', 'per-week-salary': 'week' }
async function lever(slug: string): Promise<Made[]> {
  const { data } = await getJson(`https://api.lever.co/v0/postings/${slug}?mode=json`)
  if (!Array.isArray(data)) return []
  return data.map((j: any): Made => {
    const loc = j.categories?.location ?? null
    const sr = j.salaryRange
    return {
      source: 'lever', id: `${slug}:${j.id}`, title: j.text ?? '', employer: slug,
      min: sr?.min ?? null, max: sr?.max ?? null, currency: sr?.currency ?? null, period: sr ? LEVER_INTERVAL[sr.interval] ?? null : null,
      location: loc, country: j.country ?? countryOf(loc), remote: j.workplaceType === 'remote' || isRemote(loc),
      text: [j.descriptionPlain, j.additionalPlain].filter(Boolean).join(' '), url: j.hostedUrl ?? null,
      postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : null,
    }
  })
}

// ── Ashby ─────────────────────────────────────────────────────────────────────
const ASHBY_INTERVAL: Record<string, string> = { '1 YEAR': 'year', '1 MONTH': 'month', '1 HOUR': 'hour', '1 DAY': 'day', '1 WEEK': 'week' }
async function ashby(slug: string): Promise<Made[]> {
  const { data } = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`)
  return (data?.jobs ?? []).filter((j: any) => j.isListed !== false).map((j: any): Made => {
    const comp = (j.compensation?.compensationTiers ?? []).flatMap((t: any) => t.components ?? []).find((c: any) => c.compensationType === 'Salary')
    const addrCountry = j.address?.postalAddress?.addressCountry ?? null
    return {
      source: 'ashby', id: `${slug}:${j.id}`, title: j.title ?? '', employer: slug,
      min: comp?.minValue ?? null, max: comp?.maxValue ?? null, currency: comp?.currencyCode ?? null, period: comp ? ASHBY_INTERVAL[comp.interval] ?? null : null,
      location: j.location ?? null, country: countryOf(addrCountry) ?? countryOf(j.location), remote: !!j.isRemote || isRemote(j.location),
      text: j.descriptionPlain ?? '', url: j.jobUrl ?? null, postedAt: j.publishedAt ?? null,
    }
  })
}

// ── Himalayas (удалённые вакансии) ────────────────────────────────────────────
const HIMALAYAS_QUERIES = ['copywriter', 'content writer', 'writer', 'editor', 'technical writer', 'ux writer', 'content designer',
  'social media', 'community manager', 'seo', 'content marketing', 'content strategist', 'paid media', 'performance marketing',
  'media buyer', 'ppc', 'paid social', 'user acquisition']
const HM_SENIORITY = (s: unknown): string | null => {
  const t = (Array.isArray(s) ? s.join(' ') : String(s ?? '')).toLowerCase()
  if (/senior|lead|principal|staff/.test(t)) return 'senior'
  if (/entry|junior/.test(t)) return 'junior'
  if (/mid/.test(t)) return 'middle'
  return null
}
async function himalayas(): Promise<Made[]> {
  const out: Made[] = []
  for (const q of HIMALAYAS_QUERIES) {
    for (let page = 1; page <= 25; page++) {
      const { data } = await getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&page=${page}`)
      const jobs: any[] = data?.jobs ?? []
      if (!jobs.length) break
      for (const j of jobs) {
        const restr: string[] = j.locationRestrictions ?? []
        out.push({
          source: 'himalayas', id: String(j.guid ?? j.applicationLink ?? `${j.companySlug}:${j.title}`), title: j.title ?? '', employer: j.companyName ?? null,
          min: j.minSalary ?? null, max: j.maxSalary ?? null, currency: j.currency ?? null, period: j.salaryPeriod ?? null,
          location: restr.join(', ') || 'Remote', country: restr.length === 1 ? countryOf(restr[0]) : null, remote: true,
          text: stripHtml(j.description ?? j.excerpt ?? ''), url: j.applicationLink ?? null,
          postedAt: j.pubDate ? new Date(typeof j.pubDate === 'number' ? j.pubDate * 1000 : j.pubDate).toISOString() : null,
          seniority: HM_SENIORITY(j.seniority), tags: [...(j.categories ?? []), ...(j.parentCategories ?? [])].map(String),
        })
      }
      await new Promise((ok) => setTimeout(ok, 300))
    }
  }
  return out
}

// ── Поиск открытых страниц вакансий ───────────────────────────────────────────
async function discover(slugs: string[]): Promise<Record<string, string[]>> {
  fs.mkdirSync(TMP, { recursive: true })
  const cacheFile = path.join(TMP, 'ats-boards.json')
  // Кэша нет (чистая папка, GitHub Actions) — просто ищем заново.
  let cache: Record<string, string[]> = {}
  try { if (fs.existsSync(cacheFile)) cache = JSON.parse(fs.readFileSync(cacheFile, 'utf-8')) } catch { cache = {} }
  const todo = slugs.filter((s) => !(s in cache))
  await pool(todo, async (slug) => {
    const found: string[] = []
    const [g, l, a] = await Promise.all([
      getJson(`https://boards-api.greenhouse.io/v1/boards/${slug}`),
      getJson(`https://api.lever.co/v0/postings/${slug}?mode=json&limit=1`),
      getJson(`https://api.ashbyhq.com/posting-api/job-board/${slug}`),
    ])
    if (g.status === 200) found.push('greenhouse')
    if (l.status === 200 && Array.isArray(l.data)) found.push('lever')
    if (a.status === 200 && a.data?.jobs) found.push('ashby')
    cache[slug] = found
  })
  fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1))
  return cache
}

async function main() {
  const write = process.argv.includes('--write')
  const slugs = fs.readFileSync(COMPANIES_FILE, 'utf-8').split(/\s+/).map((s) => s.trim().toLowerCase()).filter(Boolean)
  console.log(`Компаний в списке: ${slugs.length}. Ищу открытые страницы вакансий…`)
  const boards = await discover(slugs)
  const tasks: Array<[string, string]> = []
  for (const [slug, ats] of Object.entries(boards)) for (const a of ats) tasks.push([slug, a])
  const byAts = (n: string) => tasks.filter((t) => t[1] === n).length
  console.log(`Нашлось страниц: Greenhouse ${byAts('greenhouse')}, Lever ${byAts('lever')}, Ashby ${byAts('ashby')} (компаний с хотя бы одной: ${Object.values(boards).filter((x) => x.length).length})`)

  const made: Made[] = []
  let all = 0
  await pool(tasks, async ([slug, a]) => {
    const jobs = a === 'greenhouse' ? await greenhouse(slug) : a === 'lever' ? await lever(slug) : await ashby(slug)
    all += jobs.length
    made.push(...jobs)
  }, 6)
  console.log(`Всего вакансий на страницах компаний: ${all}`)
  const hm = await himalayas()
  console.log(`Himalayas (по ${HIMALAYAS_QUERIES.length} запросам): ${hm.length}`)
  made.push(...hm)

  // Наши профессии, без повторов внутри источника.
  const seen = new Set<string>()
  const rows: RawVacancy[] = []
  for (const m of made) {
    const key = `${m.source}/${m.id}`
    if (seen.has(key)) continue
    seen.add(key)
    const r = toRaw(m)
    if (r) rows.push(r)
  }
  fs.mkdirSync(TMP, { recursive: true })
  const out = path.join(TMP, `pilot-${new Date().toISOString().slice(0, 10)}.json`)
  fs.writeFileSync(out, JSON.stringify(rows))
  console.log(`Наших профессий: ${rows.length}, с зарплатой: ${rows.filter((r) => r.salaryUsd).length}. Файл: ${out}`)

  console.log(`Отсеяно без страны: ${stats.noCountry}, без работодателя: ${stats.noEmployer}. Период указан источником у ${stats.periodChecked}, расходится с определённым по сумме: ${stats.periodMismatch}`)
  const tab = (k: (r: RawVacancy) => string) => {
    const m = new Map<string, { n: number; s: number[] }>()
    for (const r of rows) { const x = m.get(k(r)) ?? { n: 0, s: [] }; x.n++; if (r.salaryUsd) x.s.push(r.salaryUsd); m.set(k(r), x) }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n).map(([key, x]) => {
      const s = x.s.sort((a, b) => a - b); const med = s.length ? Math.round(s[Math.floor(s.length / 2)]) : null
      return `${key}\t${x.n}\t${s.length}\t${med ?? '—'}`
    }).join('\n')
  }
  console.log('\n=== По профессиям: всего / с зарплатой / медиана USD в год ===\n' + tab((r) => r.profession))
  console.log('\n=== По странам ===\n' + tab((r) => r.location.country ?? '?'))
  console.log('\n=== По источникам ===\n' + tab((r) => r.source))

  if (write) {
    const { upsertVacancies } = await import('../lib/db/vacancyStore')
    const sent = await upsertVacancies(rows)
    console.log(`Записано в копилку (upsert): ${sent}`)
  } else {
    console.log('В копилку не писал (нужен флаг --write).')
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
