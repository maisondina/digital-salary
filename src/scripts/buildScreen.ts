/**
 * Данные экрана калькулятора v5 (src/data/screen.json): Россия и США.
 *
 * На экран идут сами точки зарплат (одна точка — одна вакансия) и наборы навыков
 * из вакансий, чтобы считать «сколько вакансий вам подходит». Надбавок за навык
 * здесь нет: доказать их по каждой профессии отдельно данных не хватает.
 *
 * Россия — рубли в месяц, США — доллары в год. Рынки не смешиваем.
 * Профессия — по названию вакансии (titleRules.ts). Навыки — по словарю: в России
 * из тегов Hirify, в США ещё и из текста вакансии (тегов там почти нет).
 *
 * Запуск: npx tsx src/scripts/buildScreen.ts [--dry]
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal()

import * as fs from 'fs'
import * as path from 'path'
import { readVacancies } from '../lib/db/vacancyStore'
import { professionByTitle } from '../lib/extractors/titleRules'
import { filterSalaryOutliers } from '../lib/filters/outliers'
import { gradeBandOf, BAND_ORDER } from '../lib/calc/gradeBands'
import { salaryUsdFor } from '../lib/calc/salaryPoint'
import { lookupSkill } from '../lib/skills/catalog'
import { skillsFromEnglishText } from '../lib/skills/fromEnglishText'
import { USD_RUB, FX_DATE } from '../lib/fx'
import { median } from '../lib/screen'
import type { MarketKey, ProfessionData, ScreenData } from '../lib/screen'
import type { RawVacancy } from '../lib/sources/types'

/**
 * Год, а не полгода: в базе нет вакансий за август–октябрь 2026, и с узким окном
 * майские и июньские вакансии выпали бы зимой раньше, чем накопятся новые.
 */
const WINDOW_DAYS = 365
const TOP_SKILLS = 9
/** Уровень показываем, только если по нему набралось столько зарплат. */
const MIN_LEVEL = 10
/** Середину зарплат по навыку показываем, только если набралось столько зарплат. */
const MIN_SKILL_PAY = 10

const PROFESSIONS: Record<string, { key: string; self: string[] }> = {
  'Копирайтер': { key: 'copywriter', self: ['Копирайтинг'] },
  'Редактор': { key: 'editor', self: ['Редактура'] },
  'UX-редактор': { key: 'ux-editor', self: [] },
  'Контент-маркетолог': { key: 'content-marketer', self: ['Контент-маркетинг'] },
  'Технический писатель': { key: 'technical-writer', self: ['Техническая документация'] },
  'SMM-специалист': { key: 'smm', self: ['Ведение соцсетей'] },
  'Таргетолог': { key: 'targetolog', self: [] },
  'SEO-специалист': { key: 'seo', self: ['SEO'] },
}

const isRussia = (v: RawVacancy) => v.location.country === 'RU' || (!v.location.country && v.salary.currency === 'RUB')
const isUsa = (v: RawVacancy) => v.location.country === 'US'

/** Одна и та же вакансия приходит из нескольких каналов — считаем один раз. */
function dedupe(vacancies: RawVacancy[]): RawVacancy[] {
  const seen = new Set<string>()
  return vacancies.filter((v) => {
    const k = [v.title.toLowerCase().trim(), v.employer ?? '', v.salary.from, v.salary.to].join('|')
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

function build(vacancies: RawVacancy[], self: string[], market: MarketKey): ProfessionData {
  const { kept } = filterSalaryOutliers(vacancies, market === 'ru' ? 'cis' : 'international')
  const point = (v: RawVacancy): number | null => {
    if (typeof v.salaryUsd !== 'number' || v.salaryUsd <= 0) return null
    if (market === 'ru') return Math.round((v.salaryUsd * USD_RUB) / 100) * 100
    if ((v.salary.currency ?? '').toUpperCase() !== 'USD' || v.salaryUsd < 15_000) return null
    return Math.round(v.salaryUsd / 500) * 500
  }
  const pay = kept.map(point).filter((x): x is number => x !== null).sort((a, b) => a - b)

  const sets = kept.map((v) => {
    const tags = v.skills.map((t) => lookupSkill(t)?.name).filter((n): n is string => !!n)
    return new Set(market === 'us' ? [...tags, ...skillsFromEnglishText(v.text)] : tags)
  })
  const own = new Set(self)
  const counts = new Map<string, number>()
  for (const s of sets) for (const n of s) if (!own.has(n)) counts.set(n, (counts.get(n) ?? 0) + 1)
  // Навык из одной вакансии — случайность, а не спрос.
  const top = [...counts.entries()].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru')).slice(0, TOP_SKILLS)
  const index = new Map(top.map(([n], i) => [n, i]))
  // Вакансии без единого навыка не годятся: по ним нельзя сказать, подходят ли они.
  const needs = sets
    .filter((s) => s.size > 0)
    .map((s) => [...new Set([...s].filter((n) => !own.has(n)).map((n) => index.get(n) ?? -1))].sort((a, b) => a - b))

  const levels = BAND_ORDER.map((band) => {
    const xs = kept.filter((v) => gradeBandOf(v) === band).map(point).filter((x): x is number => x !== null)
    return { band, median: median(xs), count: xs.length }
  }).filter((l) => l.count >= MIN_LEVEL)

  // Середина зарплат в вакансиях, где навык упомянут. Это описание рынка, а не цена навыка:
  // такие вакансии могут отличаться и другим (уровнем, компанией). Показываем от MIN_SKILL_PAY зарплат.
  const skills = top.map(([name, count]) => {
    const xs = kept.flatMap((v, i) => (sets[i].has(name) ? [point(v)] : [])).filter((x): x is number => x !== null)
    return { name, count, payMedian: xs.length >= MIN_SKILL_PAY ? median(xs) : null, payCount: xs.length }
  })
  return { vacancies: kept.length, pay, skills, needs, levels }
}

async function main() {
  const dry = process.argv.includes('--dry')
  const out: ScreenData = { updatedAt: new Date().toISOString(), windowDays: WINDOW_DAYS, fxDate: FX_DATE, markets: { ru: {}, us: {} } }
  const read = (market: 'cis' | 'international') => readVacancies({ market, sinceDays: WINDOW_DAYS, withSalaryOnly: false })
  const [cis, international] = await Promise.all([read('cis'), read('international')])
  for (const [market, all] of [['ru', cis], ['us', international]] as const) {
    const mine = all
      .filter(market === 'ru' ? isRussia : isUsa)
      .map((v) => (market === 'ru' ? { ...v, salaryUsd: v.salaryUsd == null ? null : salaryUsdFor('cis', v.salary, v.salaryUsd) } : v))
    console.log(`\n${market}: из базы ${all.length}, по стране ${mine.length}`)
    for (const [profession, { key, self }] of Object.entries(PROFESSIONS)) {
      const named = mine.filter((v) => professionByTitle(v.title) === profession).map((v) => ({ ...v, profession }))
      // Сито relevance.ts здесь не нужно: оно выбрасывало директологов и performance-маркетологов,
      // которых titleRules.ts уже законно отнёс к таргетологам (229 вакансий → 146, середина падала до 50 000 ₽).
      const p = build(dedupe(named), self, market)
      out.markets[market][key] = p
      console.log(`  ${key.padEnd(18)} вакансий ${String(p.vacancies).padStart(4)} · с зарплатой ${String(p.pay.length).padStart(4)} · середина ${median(p.pay)} · с навыками ${p.needs.length}, закрываемо ${p.needs.filter((n) => !n.includes(-1)).length} · ${p.levels.map((l) => `${l.band} ${l.median}/${l.count}`).join(' ')} · ${p.skills.map((s) => `${s.name} ${s.count}`).join(', ')}`)
    }
  }
  const total = Object.values(out.markets).flatMap((m) => Object.values(m)).reduce((n, p) => n + p.pay.length, 0)
  if (total === 0) throw new Error('ни одной зарплаты — файл не записан')
  if (!dry) fs.writeFileSync(path.join(process.cwd(), 'src', 'data', 'screen.json'), JSON.stringify(out) + '\n', 'utf-8')
  console.log(dry ? '\n(dry) screen.json не записан' : '\n✓ src/data/screen.json')
}

main().catch((e) => {
  console.error('❌', e)
  process.exit(1)
})
