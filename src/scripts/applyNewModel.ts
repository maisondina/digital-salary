/**
 * Подкладывает НОВУЮ МОДЕЛЬ цены навыка в витринные JSON, которые читает сайт
 * (src/data/*.json) — чтобы увидеть её на НАСТОЯЩЕМ сайте (npm run dev), не
 * подделывая интерфейс. Меняет только цифры, структуру/описания сохраняет.
 *
 * Модель (см. skillPricing.ts, diagStartCandidates.ts):
 *   base (median_salary в JSON) = СТАРТОВАЯ = логнормальный p25 профессии.
 *   каждый skill.levels[lvl].salary_impact = доля_навыка × множитель_уровня, в ₽,
 *     где доля распределяет (p90 − стартовая) по навыкам (вес = насколько навык
 *     связан с большей зарплатой, с полом → у всех плюс). Множители уровней — из
 *     грейд-лестницы. Итог на сайте = стартовая + Σ выбранных = до p90.
 *
 * ВАЖНО: это ПРОТОТИПНАЯ подкладка для просмотра. Канонический генератор —
 * buildVitrina; когда модель утвердим, переносим её туда. Оригиналы лежат в
 * src/data/_archive_*. Откат — скопировать их обратно.
 *
 * Запуск: npx tsx src/scripts/applyNewModel.ts
 */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import * as fs from 'fs'
import * as path from 'path'
import { readVacancies } from '../lib/db/vacancyStore'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { gradeBandOf } from '../lib/calc/gradeBands'
import { filterSalaryOutliers } from '../lib/filters/outliers'
import { gradeLadderMultipliers } from '../lib/calc/skillPricing'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const FX = USD_RUB
const PROF_FILE: Record<string, string> = {
  'SMM-специалист': 'smm.json',
  Таргетолог: 'targetolog.json',
  'SEO-специалист': 'seo.json',
  Копирайтер: 'copywriter.json',
  Редактор: 'editor.json',
  'Контент-маркетолог': 'content-marketer.json',
}

const sal = (v: RawVacancy) => v.salaryUsd as number
const hasSal = (v: RawVacancy) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0
const sortNum = (xs: number[]) => [...xs].sort((a, b) => a - b)
const quant = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = sortNum(xs)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}
const median = (xs: number[]) => quant(xs, 0.5)
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const sd = (xs: number[]) => {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length)
}
const startovaya = (xs: number[]) => {
  const logs = xs.filter((x) => x > 0).map(Math.log)
  return Math.exp(mean(logs) - 0.6745 * sd(logs))
}
const r100 = (n: number) => Math.round(n / 100) * 100
const usdToRub = (u: number) => r100(u * FX)

async function classifyAll(vacs: RawVacancy[]): Promise<RawVacancy[]> {
  const out: RawVacancy[] = []
  for (const v of vacs) {
    const r = await classifyProfession(
      { cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null },
      { cacheOnly: true },
    )
    if (!r.profession) continue
    out.push({ ...v, profession: r.profession, skills: [...new Set(v.skills.map((s) => lookupSkill(s)?.name).filter(Boolean) as string[])] })
  }
  return out
}

async function main() {
  console.log('Читаю CIS 180д…')
  const raw = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const all = await classifyAll(raw)
  const byProf = new Map<string, RawVacancy[]>()
  for (const v of all) (byProf.get(v.profession) ?? byProf.set(v.profession, []).get(v.profession)!).push(v)

  const dataDir = path.join(process.cwd(), 'src', 'data')
  for (const [prof, file] of Object.entries(PROF_FILE)) {
    const fp = path.join(dataDir, file)
    if (!fs.existsSync(fp)) {
      console.log(`  ${file}: нет файла, пропуск`)
      continue
    }
    const demand = byProf.get(prof)
    if (!demand) {
      console.log(`  ${file}: нет данных в копилке, пропуск`)
      continue
    }
    const salaried = filterSalaryOutliers(demand.filter(hasSal)).kept
    if (salaried.length < 10) {
      console.log(`  ${file}: мало зарплатных (${salaried.length}), пропуск`)
      continue
    }
    const xs = salaried.map(sal)
    const start = startovaya(xs)
    const p90 = quant(xs, 0.9)
    const gap = Math.max(1, p90 - start)
    const remote = demand.filter((v) => v.location.remote).length / demand.length

    const band: Record<string, number[]> = { junior: [], middle: [], senior: [] }
    for (const v of salaried) {
      const b = gradeBandOf(v)
      if (b) band[b].push(sal(v))
    }
    const mult = gradeLadderMultipliers(
      { junior: median(band.junior), middle: median(band.middle), senior: median(band.senior) },
      { junior: band.junior.length, middle: band.middle.length, senior: band.senior.length },
    )

    const json = JSON.parse(fs.readFileSync(fp, 'utf-8'))
    const skillNames: string[] = (json.skills ?? []).map((s: any) => s.name)
    // вес каждого навыка из JSON по данным копилки
    const floor = 0.05 * gap
    const rawW = skillNames.map((name) => {
      const withS = median(salaried.filter((v) => v.skills.includes(name)).map(sal))
      return Math.max(floor, withS - start)
    })
    const sumW = rawW.reduce((a, b) => a + b, 0) || 1
    const valueExpertUsd = rawW.map((w) => (w / sumW) * gap)

    // мутируем JSON: база = стартовая, надбавки = доля × множитель уровня
    const startRub = usdToRub(start)
    json.base_salary = startRub
    if (json.regions?.russia) {
      json.regions.russia.median_salary = startRub
      json.regions.russia.vacancy_count = salaried.length
      json.regions.russia.remote_share = remote
      json.regions.russia.sufficient = true
      json.regions.russia.small_sample_note = salaried.length < 100
      // p25/p75 как ориентиры рынка (медиана/верх) — кладём реальные
      json.regions.russia.p25_salary = usdToRub(median(xs)) // «типичная по рынку»
      json.regions.russia.p75_salary = usdToRub(p90) // «верх рынка»
    }
    ;(json.skills ?? []).forEach((s: any, i: number) => {
      const vExp = valueExpertUsd[i]
      s.provisional = false
      s.levels.basic.salary_impact = usdToRub(vExp * mult.basic)
      s.levels.confident.salary_impact = usdToRub(vExp * mult.confident)
      s.levels.expert.salary_impact = usdToRub(vExp * mult.expert)
    })
    json.meta = json.meta ?? {}
    json.meta.updated_at = new Date().toISOString()
    json.meta.model = 'prototype-startovaya-v1'

    fs.writeFileSync(fp, JSON.stringify(json, null, 2) + '\n', 'utf-8')
    console.log(
      `  ✓ ${file}: стартовая ${startRub.toLocaleString('ru-RU')}₽ · верх ${usdToRub(p90).toLocaleString('ru-RU')} · удал. ${Math.round(remote * 100)}% · множ. ${mult.basic}/${mult.confident}/${mult.expert} · навыков ${skillNames.length}`,
    )
  }
  console.log('\n✅ Готово. Сайт (npm run dev) теперь покажет новую модель. Оригиналы — в src/data/_archive_*.')
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
