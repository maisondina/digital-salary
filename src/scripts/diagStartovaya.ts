/**
 * Как ПРАВИЛЬНО считать «стартовую» (базу без навыков).
 *
 * Идея проверки: стартовая = сколько платят за вакансию профессии с МИНИМУМОМ
 * спец-навыков (bare role). Это эмпирическая величина, не выдуманный перцентиль.
 * Считаем медиану зарплаты по подвыборкам «0 навыков», «≤1», «≤2» и сравниваем
 * с перцентилями p10/p25 — чтобы увидеть: (а) хватает ли таких вакансий,
 * (б) куда попадает стартовая в распределении, (в) можно ли на неё опереться.
 *
 * Запуск: npx tsx src/scripts/diagStartovaya.ts
 */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { filterSalaryOutliers } from '../lib/filters/outliers'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const FX = USD_RUB
const kr = (usd: number) => `${Math.round((usd * FX) / 1000)}k₽`
const sal = (v: RawVacancy) => v.salaryUsd as number
const hasSal = (v: RawVacancy) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0
const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const quant = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}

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

  for (const prof of ['SMM-специалист', 'Таргетолог', 'SEO-специалист', 'Копирайтер']) {
    const demand = byProf.get(prof)
    if (!demand) continue
    const salaried = filterSalaryOutliers(demand.filter(hasSal)).kept
    if (salaried.length < 10) continue
    const xs = salaried.map(sal)
    console.log(`\n══════ ${prof} (зарплатных ${salaried.length}) ══════`)
    console.log(`распределение: p10 ${kr(quant(xs, 0.1))} · p25 ${kr(quant(xs, 0.25))} · медиана ${kr(median(xs))} · p75 ${kr(quant(xs, 0.75))} · p90 ${kr(quant(xs, 0.9))}`)

    // сколько катало­жных навыков у вакансии
    const bucket = (n: number) => (n === 0 ? '0' : n === 1 ? '1' : n === 2 ? '2' : n <= 4 ? '3-4' : '5+')
    const groups: Record<string, number[]> = { '0': [], '1': [], '2': [], '3-4': [], '5+': [] }
    for (const v of salaried) groups[bucket(v.skills.length)].push(sal(v))
    console.log('по числу спец-навыков в вакансии:')
    for (const b of ['0', '1', '2', '3-4', '5+']) {
      const g = groups[b]
      if (g.length) console.log(`   ${b.padEnd(4)} навыков: n=${String(g.length).padStart(3)}  медиана ${kr(median(g))}`)
    }
    // кандидаты в «стартовую»
    const le1 = salaried.filter((v) => v.skills.length <= 1).map(sal)
    const le2 = salaried.filter((v) => v.skills.length <= 2).map(sal)
    console.log(`КАНДИДАТЫ в стартовую:`)
    console.log(`   медиана «≤1 навык» = ${kr(median(le1))} (n=${le1.length})   ← самый честный «bare role»`)
    console.log(`   медиана «≤2 навыка» = ${kr(median(le2))} (n=${le2.length})`)
    console.log(`   для сравнения p25 = ${kr(quant(xs, 0.25))}, p10 = ${kr(quant(xs, 0.1))}`)
    // среднее число навыков — для калибровки «типичный набор → медиана»
    const avgSkills = salaried.reduce((a, v) => a + v.skills.length, 0) / salaried.length
    console.log(`   среднее число спец-навыков в вакансии: ${avgSkills.toFixed(1)} (нужно для калибровки климба)`)
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
