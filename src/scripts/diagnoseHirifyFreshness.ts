/**
 * Диагностика «свежести» вакансий Hirify — чтобы решить, что считать
 * «актуальным» (на основе данных, а не на глаз).
 *
 * Только чтение, без ИИ — денег не тратит. Что делает:
 *   1. Тянет вакансии нашей ниши (СНГ) на заданный период, проходя ВСЕ страницы.
 *   2. Считает реальный возраст каждой по `updated_at` и раскладывает по
 *      возрастным группам (0–7 дн., 7–30, 30–60, 60–90, 90–180, 180–365, >365).
 *   3. По каждой группе: сколько вакансий, сколько с зарплатой, и МЕДИАНА
 *      зарплаты в группе. Если медиана почти не меняется с возрастом — рынок
 *      стабилен, можно брать широкое окно. Если скачет — окно надо узкое.
 *   4. Показывает реальный охват: самая старая и самая свежая дата — видно,
 *      сколько истории Hirify вообще отдаёт.
 *
 * Запуск:
 *   npm run diagnose-freshness                       # период year, вся ниша
 *   npm run diagnose-freshness -- --period month     # только месяц
 *   npm run diagnose-freshness -- --prof Копирайтер   # сузить по навыкам профессии
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal()

import { MARKET_BOUNDS } from '../lib/calc/marketStats'
import { USD_RUB } from '../lib/fx'

const BASE = process.env.HIRIFY_API_BASE_URL || 'https://api.hirify.me/api'
const KEY = process.env.HIRIFY_API_KEY || ''
const CIS_SOURCES = 'telegram,hirify,hirify_recruiter'
const NICHE = 'marketing,content_creation'

// Те же теги навыков, что в коннекторе, — чтобы сузить до профессии при --prof.
const SKILLS_BY_PROFESSION: Record<string, string[]> = {
  Копирайтер: ['copywriting', 'копирайтинг', 'копирайтер', 'копирайт', 'content writing'],
  'SMM-специалист': ['smm', 'smm strategy', 'smm стратегия', 'social media marketing'],
  Таргетолог: ['targeting', 'retargeting', 'targeted advertising', 'mytarget'],
  'SEO-специалист': ['seo', 'technical seo', 'seo optimization', 'seo strategy'],
}

function arg(flag: string): string | null {
  const i = process.argv.indexOf(flag)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null
}

interface Row {
  updatedAt: Date | null
  usd: number | null
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2)
}

async function fetchAll(period: string, skillsCsv: string | null): Promise<Row[]> {
  const rows: Row[] = []
  let page = 1
  const maxPages = 300
  while (page <= maxPages) {
    const params = new URLSearchParams({
      specializations: NICHE,
      sources: CIS_SOURCES,
      period,
      page: String(page),
    })
    if (skillsCsv) {
      params.set('skills', skillsCsv)
      params.set('skills_match_type', 'OR')
    }
    const res = await fetch(`${BASE}/partner/vacancies?${params.toString()}`, {
      headers: { 'X-API-Key': KEY, Accept: 'application/json' },
    })
    if (!res.ok) {
      console.log(`   ⚠ страница ${page}: HTTP ${res.status} ${res.statusText}`)
      break
    }
    const data: any = await res.json()
    const items: any[] = Array.isArray(data?.data) ? data.data : []
    if (items.length === 0) break
    for (const v of items) {
      let d: Date | null = null
      if (typeof v.updated_at === 'string') {
        const parsed = new Date(v.updated_at)
        if (!isNaN(parsed.getTime())) d = parsed
      }
      const usd = v.salary && typeof v.salary.salary_in_usd === 'number' ? v.salary.salary_in_usd : null
      rows.push({ updatedAt: d, usd })
    }
    const last = typeof data.last_page === 'number' ? data.last_page : page
    if (page === 1) console.log(`   total=${data.total ?? '?'}, страниц=${last}`)
    if (page >= last || !data.next_page_url) break
    page++
  }
  return rows
}

// Возрастные группы (нижняя граница в днях; верхняя — следующая).
const BUCKETS = [0, 7, 30, 60, 90, 180, 365, Infinity]

function bucketLabel(lo: number, hi: number): string {
  if (hi === Infinity) return `старше ${lo} дн.`
  if (lo === 0) return `0–${hi} дн.`
  return `${lo}–${hi} дн.`
}

async function main() {
  const period = arg('--period') || 'year'
  const prof = arg('--prof')
  const skillsCsv = prof && SKILLS_BY_PROFESSION[prof] ? SKILLS_BY_PROFESSION[prof].join(',') : null

  console.log('\n=== Свежесть вакансий Hirify (СНГ) ===\n')
  console.log(`Период запроса: ${period}`)
  console.log(`Срез: ${prof ? `профессия "${prof}" (по навыкам)` : 'вся ниша marketing+content_creation'}`)
  if (!KEY) {
    console.log('\n❌ HIRIFY_API_KEY пуст. Проверь .env.local (npm run check-env).')
    process.exit(0)
  }

  console.log('\nТяну все страницы …')
  const rows = await fetchAll(period, skillsCsv)
  console.log(`   получено вакансий: ${rows.length}`)

  const withDate = rows.filter((r) => r.updatedAt) as { updatedAt: Date; usd: number | null }[]
  const noDate = rows.length - withDate.length
  if (withDate.length === 0) {
    console.log('   Нет дат updated_at — не могу разложить по возрасту.')
    process.exit(0)
  }

  const now = Date.now()
  const dates = withDate.map((r) => r.updatedAt.getTime())
  const oldest = new Date(Math.min(...dates))
  const newest = new Date(Math.max(...dates))
  const spanDays = Math.round((Math.max(...dates) - Math.min(...dates)) / 86_400_000)
  console.log(`\nОхват по датам: с ${oldest.toISOString().slice(0, 10)} по ${newest.toISOString().slice(0, 10)} (~${spanDays} дн.)`)
  if (noDate) console.log(`   (без даты: ${noDate} — в разбивку не вошли)`)

  const bounds = MARKET_BOUNDS.cis
  const fx = USD_RUB

  console.log('\nРазбивка по возрасту (по updated_at):')
  console.log('   группа            всего   с зарплатой   медиана $/мес   ≈ ₽')
  let cumTotal = 0
  let cumSalary = 0
  for (let i = 0; i < BUCKETS.length - 1; i++) {
    const lo = BUCKETS[i]
    const hi = BUCKETS[i + 1]
    const inBucket = withDate.filter((r) => {
      const age = (now - r.updatedAt.getTime()) / 86_400_000
      return age >= lo && age < hi
    })
    if (inBucket.length === 0) continue
    const salaried = inBucket
      .map((r) => r.usd)
      .filter((u): u is number => typeof u === 'number' && u >= bounds.min && u <= bounds.max)
    const med = median(salaried)
    cumTotal += inBucket.length
    cumSalary += salaried.length
    const rub = med ? (Math.round((med * fx) / 100) * 100).toLocaleString('ru-RU') : '—'
    console.log(
      `   ${bucketLabel(lo, hi).padEnd(16)} ${String(inBucket.length).padStart(5)} ${String(salaried.length).padStart(12)} ${String(med || '—').padStart(13)} ${rub.padStart(10)}`,
    )
  }

  console.log('\nНакопительно (сколько данных при разном окне «актуального»):')
  for (const win of [30, 60, 90, 180, 365]) {
    const inWin = withDate.filter((r) => (now - r.updatedAt.getTime()) / 86_400_000 < win)
    const salaried = inWin.filter(
      (r) => typeof r.usd === 'number' && (r.usd as number) >= bounds.min && (r.usd as number) <= bounds.max,
    )
    const med = median(salaried.map((r) => r.usd as number))
    console.log(
      `   за последние ${String(win).padStart(3)} дн.: вакансий ${String(inWin.length).padStart(4)}, с зарплатой ${String(salaried.length).padStart(4)}, медиана $${med || '—'}/мес`,
    )
  }

  console.log(
    '\nКак читать: если медиана по возрастным группам и по окнам почти не меняется —\n' +
      'рынок стабилен, можно брать широкое окно (больше данных). Если медиана заметно\n' +
      'дрейфует от свежих к старым — окно для зарплат надо держать узким.\n',
  )
}

main().catch((e) => {
  console.error('\n❌ Ошибка diagnose-freshness:', e)
  process.exit(1)
})
