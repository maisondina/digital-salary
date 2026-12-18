/**
 * ПОЛНОЦЕННЫЙ подбор способа считать «стартовую» (база калькулятора).
 *
 * Сравниваем кандидатов и проверяем их УСТОЙЧИВОСТЬ бутстрэпом: пересэмплируем
 * зарплатную выборку профессии с возвращением B раз, каждый раз считаем
 * стартовую, и смотрим, насколько она скачет (коэффициент вариации CV = σ/среднее).
 * Хорошая стартовая: (1) устойчивая (низкий CV), (2) разумно расположена —
 * заметно ниже медианы, но не «за еду», (3) считается у всех профессий.
 *
 * Кандидаты:
 *   emp p25 / p20 / p15        — эмпирические перцентили
 *   logN p25 / p15             — перцентиль по лог-нормали: exp(μ − z·σ) на ln(зарплат)
 *                                (использует ВСЕ точки → стабильнее на малых выборках)
 *   junior                     — медиана junior-вакансий (вход по грейду)
 *
 * Запуск: npx tsx src/scripts/diagStartCandidates.ts
 */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { filterSalaryOutliers } from '../lib/filters/outliers'
import { gradeBandOf } from '../lib/calc/gradeBands'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const FX = USD_RUB
const kr = (usd: number) => `${Math.round((usd * FX) / 1000)}k₽`
const sal = (v: RawVacancy) => v.salaryUsd as number
const hasSal = (v: RawVacancy) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0
const sortNum = (xs: number[]) => [...xs].sort((a, b) => a - b)
const median = (xs: number[]) => quant(xs, 0.5)
const quant = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = sortNum(xs)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const sd = (xs: number[]) => {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length)
}
// перцентиль по лог-нормали
const logNormPct = (xs: number[], z: number) => {
  const logs = xs.filter((x) => x > 0).map(Math.log)
  return Math.exp(mean(logs) - z * sd(logs))
}
const Z = { p25: 0.6745, p20: 0.8416, p15: 1.0364, p10: 1.2816 }

type Method = { name: string; fn: (xs: number[], grades?: number[]) => number }

async function classifyAll(vacs: RawVacancy[]): Promise<RawVacancy[]> {
  const out: RawVacancy[] = []
  for (const v of vacs) {
    const r = await classifyProfession(
      { cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null },
      { cacheOnly: true },
    )
    if (!r.profession) continue
    out.push({ ...v, profession: r.profession, skills: v.skills })
  }
  return out
}

function bootstrapCV(xs: number[], fn: (s: number[]) => number, B = 400): { meanV: number; cv: number } {
  const vals: number[] = []
  const n = xs.length
  for (let b = 0; b < B; b++) {
    const s: number[] = new Array(n)
    for (let i = 0; i < n; i++) s[i] = xs[(Math.random() * n) | 0]
    const v = fn(s)
    if (Number.isFinite(v) && v > 0) vals.push(v)
  }
  const m = mean(vals)
  return { meanV: m, cv: m ? (sd(vals) / m) * 100 : Infinity }
}

async function main() {
  console.log('Читаю CIS 180д…')
  const raw = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const all = await classifyAll(raw)
  const byProf = new Map<string, RawVacancy[]>()
  for (const v of all) (byProf.get(v.profession) ?? byProf.set(v.profession, []).get(v.profession)!).push(v)

  const methods: Method[] = [
    { name: 'emp p25', fn: (xs) => quant(xs, 0.25) },
    { name: 'emp p20', fn: (xs) => quant(xs, 0.2) },
    { name: 'emp p15', fn: (xs) => quant(xs, 0.15) },
    { name: 'logN p25', fn: (xs) => logNormPct(xs, Z.p25) },
    { name: 'logN p15', fn: (xs) => logNormPct(xs, Z.p15) },
  ]

  for (const prof of ['SMM-специалист', 'Таргетолог', 'SEO-специалист', 'Копирайтер', 'Редактор', 'Контент-маркетолог']) {
    const demand = byProf.get(prof)
    if (!demand) continue
    const salaried = filterSalaryOutliers(demand.filter(hasSal)).kept
    const xs = salaried.map(sal)
    if (xs.length < 12) continue
    const med = median(xs)
    const p90 = quant(xs, 0.9)
    // junior медиана
    const jr = salaried.filter((v) => gradeBandOf(v) === 'junior').map(sal)
    const jrMed = jr.length >= 5 ? median(jr) : null

    console.log(`\n══════ ${prof}  (n=${xs.length}, медиана ${kr(med)}, p90 ${kr(p90)}) ══════`)
    console.log('  способ        значение   % от медианы   устойчивость(CV, меньше=лучше)')
    const rows: Array<{ name: string; val: number; cv: number }> = []
    for (const m of methods) {
      const val = m.fn(xs)
      const { cv } = bootstrapCV(xs, m.fn)
      rows.push({ name: m.name, val, cv })
      console.log(`  ${m.name.padEnd(12)} ${kr(val).padStart(7)}     ${String(Math.round((val / med) * 100)).padStart(3)}%          CV ${cv.toFixed(1)}%`)
    }
    if (jrMed) {
      const { cv } = bootstrapCV(jr, median)
      console.log(`  junior med   ${kr(jrMed).padStart(7)}     ${String(Math.round((jrMed / med) * 100)).padStart(3)}%          CV ${cv.toFixed(1)}% (n=${jr.length})`)
    } else {
      console.log(`  junior med        —      (джунов < 5, ненадёжно)`)
    }
    // рекомендация: самый устойчивый среди разумно расположенных (45–75% медианы)
    const sane = rows.filter((r) => r.val >= 0.4 * med && r.val <= 0.8 * med)
    const pick = (sane.length ? sane : rows).sort((a, b) => a.cv - b.cv)[0]
    console.log(`  → самый устойчивый из разумных: ${pick.name} = ${kr(pick.val)} (CV ${pick.cv.toFixed(1)}%)`)
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
