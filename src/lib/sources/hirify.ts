/**
 * Коннектор Hirify — ОСНОВНОЙ источник данных с 29.05.2026.
 *
 * Hirify — мета-агрегатор: сам собирает вакансии из 960+ Telegram-каналов,
 * career-сайтов компаний и от рекрутеров, отдаёт их структурированно через
 * партнёрский API (read-only). Поэтому он заменяет нам собственные парсеры
 * Telegram/SuperJob и т. п.
 *
 * Эндпоинт: GET {BASE}/partner/vacancies (ключ в заголовке X-API-Key).
 * Документация — приватный файл от создателя Hirify (в репозиторий НЕ кладём).
 *
 * ── Два рынка (КРИТИЧНО, см. METHODOLOGY.md → «Два рынка») ──────────────
 * Поле salary.salary_in_usd приходит в долларах БЕЗ периода. Период зависит
 * от источника вакансии:
 *   • СНГ (sources=telegram,hirify,hirify_recruiter) — за МЕСЯЦ;
 *   • международный (sources=global,ru-global)       — за ГОД.
 * Поэтому коннектор всегда работает в рамках ОДНОГО рынка (query.market) и
 * проставляет его в каждую RawVacancy. Смешивать рынки в одной медиане нельзя.
 *
 * ── Реальная структура ответа (проба 29.05.2026) ──────────────────────
 *   { current_page, last_page, total, next_page_url, data: [ {
 *       id, title, slug, url, text, company_title,
 *       work_format ("remote"|"hybrid"|"onsite"), work_type ("fulltime"|…),
 *       updated_at,
 *       salary: { currency, min, max, salary_in_usd } | null,
 *       specializations: [{ code, name }],
 *       grades: [{ id, name }]   // часто [] (грейд не указан)
 *       regions: [{ code, name }] // часто [] или name=null — только код
 *       tags:    [{ name }]       // навыки, англо/смешанные («smm», «copywriting»)
 *   } ] }
 *
 * Заметки по данным (из пробы):
 *   • Зарплата есть примерно у половины вакансий; salary=null → отбрасываем.
 *   • salary_in_usd проставлен даже когда max=null (Hirify считает сам) —
 *     поэтому это и есть наша «точка на вакансию», вилку не реконструируем.
 *   • regions часто пустые/без названий — география ненадёжна; не форсируем
 *     город, страну ставим только по коду региона, иначе null.
 */

import type {
  RawVacancy,
  SourceConnector,
  FetchQuery,
  Salary,
  Location,
  Currency,
  Market,
} from './types'
import { salaryUsdFor } from '../calc/salaryPoint'

const BASE_URL = process.env.HIRIFY_API_BASE_URL || 'https://api.hirify.me/api'

/**
 * Наша ниша (редакторы / копирайтеры / маркетологи) живёт в этих
 * специализациях Hirify. Сужение до конкретной профессии (Копирайтер vs SMM)
 * делает общий пост-фильтр релевантности (filterByRelevance) по title/skills.
 */
const NICHE_SPECIALIZATIONS = 'marketing,content_creation'

/** Источники по рынкам. Определяют период зарплаты (см. шапку файла). */
const MARKET_SOURCES: Record<Market, string> = {
  cis: 'telegram,hirify,hirify_recruiter',
  international: 'global,ru-global',
}

/**
 * Теги навыков Hirify для точечной выборки по профессии (фильтр `skills` на
 * стороне API, режим OR). Коды взяты из /partner/dictionary/skills (проба
 * 29.05.2026): теги есть и по-английски, и по-русски как отдельные значения.
 *
 * Зачем: специализации marketing+content_creation — это вся куча (SMM,
 * таргет, маркетологи). Фильтр по навыку отдаёт ПЛОТНЫЙ поток нужной
 * профессии, не выкачивая всё подряд. Релевантность по заголовку
 * (filterByRelevance) остаётся вторым ситом — потому что, например, тег
 * `copywriting` есть и у SMM-вакансий.
 *
 * ВНИМАНИЕ: это решение таксономии. Состав списков — зона Дины
 * (см. PROFESSIONS.md). Здесь — рабочий старт по кодам из справочника.
 */
const HIRIFY_SKILLS_BY_PROFESSION: Record<string, string[]> = {
  Копирайтер: ['copywriting', 'копирайтинг', 'копирайтер', 'копирайт', 'content writing'],
  'SMM-специалист': ['smm', 'smm strategy', 'smm стратегия', 'social media marketing'],
  Таргетолог: ['targeting', 'retargeting', 'targeted advertising', 'mytarget'],
  'SEO-специалист': ['seo', 'technical seo', 'seo optimization', 'seo strategy'],
}

/** Сколько страниц тянуть за вызов по умолчанию (15 вакансий на странице). */
const DEFAULT_MAX_PAGES = 20

/** Коды регионов Hirify → ISO-код страны. Дополняем по мере находок. */
const REGION_CODE_TO_COUNTRY: Record<string, string> = {
  russia: 'RU',
  belarus: 'BY',
  kazakhstan: 'KZ',
  ukraine: 'UA',
  armenia: 'AM',
  georgia: 'GE',
  azerbaijan: 'AZ',
  uzbekistan: 'UZ',
  kyrgyzstan: 'KG',
}

interface HirifySalary {
  currency?: string
  min?: number | null
  max?: number | null
  salary_in_usd?: number | null
}

interface HirifyVacancy {
  id: number
  title?: string
  slug?: string
  url?: string
  text?: string
  company_title?: string | null
  work_format?: string[] | string | null
  updated_at?: string
  salary?: HirifySalary | null
  grades?: Array<{ name?: string }>
  regions?: Array<{ code?: string }>
  tags?: Array<{ name?: string }>
}

interface HirifyPage {
  current_page?: number
  last_page?: number
  total?: number
  next_page_url?: string | null
  data?: HirifyVacancy[]
}

function normalizeCurrency(c: unknown): Currency {
  if (typeof c !== 'string' || !c) return 'USD'
  return c.toUpperCase()
}

function firstGrade(grades: HirifyVacancy['grades']): string | null {
  if (!Array.isArray(grades) || grades.length === 0) return null
  const name = grades[0]?.name
  return typeof name === 'string' && name.trim() ? name.trim() : null
}

function parseLocation(regions: HirifyVacancy['regions'], workFormat?: string[] | string | null): Location {
  // Hirify отдаёт work_format СПИСКОМ: ["remote"] | ["onsite"] | ["hybrid"] | [].
  // (Раньше сравнивали список со строкой → всегда false → фейковые 0% удалёнки.)
  const formats = Array.isArray(workFormat)
    ? workFormat.map((f) => String(f).toLowerCase())
    : typeof workFormat === 'string'
      ? [workFormat.toLowerCase()]
      : []
  const remote = formats.includes('remote') || formats.includes('hybrid')
  let country: string | null = null
  if (Array.isArray(regions)) {
    for (const r of regions) {
      const code = typeof r?.code === 'string' ? r.code.toLowerCase() : ''
      if (code && REGION_CODE_TO_COUNTRY[code]) {
        country = REGION_CODE_TO_COUNTRY[code]
        break
      }
    }
  }
  // Город Hirify в этих данных не отдаёт (только страну/макрорегион) — null.
  return { city: null, country, remote }
}

function extractSkills(tags: HirifyVacancy['tags']): string[] {
  if (!Array.isArray(tags)) return []
  const out: string[] = []
  for (const t of tags) {
    const name = t?.name
    if (typeof name === 'string' && name.trim()) out.push(name.trim())
  }
  return out
}

/**
 * Превратить вакансию Hirify в RawVacancy. Возвращает null, если у вакансии
 * нет зарплаты в USD — такие в расчёт медианы не идут (методология).
 */
function toRawVacancy(
  v: HirifyVacancy,
  profession: string,
  market: Market,
  includeNoSalary = false,
): RawVacancy | null {
  const title = typeof v.title === 'string' ? v.title.trim() : ''
  if (!title) return null

  const s = v.salary
  const rawUsd = s && typeof s.salary_in_usd === 'number' ? s.salary_in_usd : null
  const hasSalary = rawUsd !== null && rawUsd > 0
  // Нет зарплаты: для медианы такая вакансия бесполезна — отбрасываем. Но если
  // includeNoSalary, оставляем (salaryUsd=null) для анализа навыков.
  if (!hasSalary && !includeNoSalary) return null

  const salary: Salary = {
    from: s && typeof s.min === 'number' ? s.min : null,
    to: s && typeof s.max === 'number' ? s.max : null,
    currency: normalizeCurrency(s?.currency),
  }
  // Точку считаем сами из вилки: период salary_in_usd у Hirify менялся
  // (в декабре 2026 — месячная сумма от годовой вилки). См. calc/salaryPoint.ts.
  const salaryUsd = hasSalary ? salaryUsdFor(market, salary, rawUsd) : null

  // %hirify_global% и подобные — заглушки вместо названия компании, не работодатель.
  const rawEmployer = typeof v.company_title === 'string' ? v.company_title.trim() : ''
  const employer = rawEmployer && !/^%.*%$/.test(rawEmployer) ? rawEmployer : null

  const location = parseLocation(v.regions, v.work_format)
  const skills = extractSkills(v.tags)
  const grade = firstGrade(v.grades)

  let postedAt: Date | null = null
  if (typeof v.updated_at === 'string') {
    const d = new Date(v.updated_at)
    if (!isNaN(d.getTime())) postedAt = d
  }

  const url = typeof v.url === 'string' && v.url ? v.url : null

  // text — для спам-фильтра, дедупа и подстраховки поиска навыков.
  const text = [title, employer, v.text, skills.join(', ')].filter(Boolean).join(' — ')

  return {
    source: 'hirify',
    sourceId: String(v.id),
    profession,
    professionRaw: title,
    title,
    employer,
    salary,
    location,
    skills,
    text,
    url,
    postedAt,
    fetchedAt: new Date(),
    salaryUsd,
    market,
    grade,
  }
}

async function fetchPage(
  market: Market,
  page: number,
  skillsCsv: string | null,
): Promise<HirifyPage | null> {
  const key = process.env.HIRIFY_API_KEY
  if (!key) {
    console.warn('[hirify] HIRIFY_API_KEY не задан — пропускаю источник.')
    return null
  }
  const params = new URLSearchParams({
    specializations: NICHE_SPECIALIZATIONS,
    sources: MARKET_SOURCES[market],
    period: 'month', // свежесть вакансии (не путать с периодом зарплаты)
    page: String(page),
  })
  // Точечная выборка по навыку (если для профессии заданы теги): плотный поток
  // нужной роли вместо всей маркетинговой кучи. Режим OR — любой из тегов.
  if (skillsCsv) {
    params.set('skills', skillsCsv)
    params.set('skills_match_type', 'OR')
  }
  const url = `${BASE_URL}/partner/vacancies?${params.toString()}`
  try {
    const res = await fetch(url, {
      headers: { 'X-API-Key': key, Accept: 'application/json' },
    })
    if (!res.ok) {
      console.warn(`[hirify] ${url} → HTTP ${res.status}`)
      return null
    }
    return (await res.json()) as HirifyPage
  } catch (e) {
    console.warn(`[hirify] fetch error (page ${page}):`, (e as Error).message)
    return null
  }
}

export const hirifySource: SourceConnector = {
  name: 'hirify',

  async fetch(query: FetchQuery): Promise<RawVacancy[]> {
    const market: Market = query.market ?? 'cis'
    const maxPages = query.maxPages ?? DEFAULT_MAX_PAGES
    const limit = query.limit ?? Infinity
    const includeNoSalary = query.includeNoSalary ?? false

    const skills = HIRIFY_SKILLS_BY_PROFESSION[query.profession]
    // noSkillFilter — забрать всю нишу целиком (для сбора в копилку).
    const skillsCsv = query.noSkillFilter ? null : skills && skills.length ? skills.join(',') : null

    const out: RawVacancy[] = []
    let page = 1

    while (page <= maxPages && out.length < limit) {
      const pageData = await fetchPage(market, page, skillsCsv)
      if (!pageData || !Array.isArray(pageData.data) || pageData.data.length === 0) break

      for (const v of pageData.data) {
        const rv = toRawVacancy(v, query.profession, market, includeNoSalary)
        if (rv) out.push(rv)
        if (out.length >= limit) break
      }

      const last = typeof pageData.last_page === 'number' ? pageData.last_page : page
      if (page >= last || !pageData.next_page_url) break
      page++
    }

    return out
  },
}
