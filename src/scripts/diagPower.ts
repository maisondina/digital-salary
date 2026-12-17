/** Сколько вакансий нужно, чтобы достоверно оценить надбавку за навык (и за уровень).
 *  Считаем на реальных данных SMM. Временный диагностический скрипт. */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { filterByRelevance } from '../lib/filters/relevance'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { gradeBandOf } from '../lib/calc/gradeBands'
import type { RawVacancy } from '../lib/sources/types'

const PROF = 'SMM-специалист'
const SKILL = 'Видеомонтаж' // сбалансированный навык (встречается примерно у половины)

const sd = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1))
}
// n, нужное чтобы стандартная ошибка коэффициента была = targetSE (оптимистично, без коллинеарности)
const nFor = (sigma: number, p: number, targetSE: number) => Math.ceil((sigma / (targetSE * Math.sqrt(p * (1 - p)))) ** 2)

async function main() {
  const all = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const { kept } = filterByRelevance(all.map((v) => ({ ...v, profession: PROF })))
  const conf: RawVacancy[] = []
  for (const v of kept) {
    const r = await classifyProfession({ cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null }, { cacheOnly: true })
    if (r.profession === PROF) conf.push({ ...v, skills: [...new Set(v.skills.map((s) => lookupSkill(s)?.name).filter(Boolean) as string[])] })
  }
  const salaried = conf.filter((v) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0)
  const logs = salaried.map((v) => Math.log(v.salaryUsd as number))
  const sigma = sd(logs)
  const withSkill = salaried.filter((v) => v.skills.includes(SKILL)).length
  const p = withSkill / salaried.length
  const graded = salaried.filter((v) => gradeBandOf(v) !== null).length
  const gradeCov = graded / salaried.length

  // Текущая точность
  const curSE = sigma / (Math.sqrt(salaried.length) * Math.sqrt(p * (1 - p)))
  const half = (se: number) => Math.round((Math.exp(1.96 * se) - 1) * 100) // полуширина 95% интервала в %

  console.log(`\nПрофессия: ${PROF}, навык: ${SKILL}`)
  console.log(`Зарплатных вакансий за 180 дн.: ${salaried.length}`)
  console.log(`Разброс зарплат (σ от log): ${sigma.toFixed(2)} (это очень большой разброс)`)
  console.log(`Навык встречается у ${withSkill} (${Math.round(p * 100)}%)`)
  console.log(`С указанным грейдом: ${graded} (${Math.round(gradeCov * 100)}%)`)
  console.log(`\nСЕЙЧАС: интервал оценки надбавки ≈ ±${half(curSE)}% — поэтому цифре верить нельзя.`)

  // Цели точности
  const seSig = 0.15 / 1.96 // чтобы надбавка +15% едва была значима (интервал касается нуля)
  const seUseful = 0.035 // чтобы интервал был ±~7% (надбавке можно доверять)
  const nSig = nFor(sigma, p, seSig)
  const nUseful = nFor(sigma, p, seUseful)

  // nSig и nUseful — это уже ВСЕГО зарплатных вакансий профессии (баланс навыка p
  // учтён внутри формулы через p(1-p)). Ничего больше делить не нужно.
  console.log(`\n=== ОДНА надбавка за навык (без разбивки по уровням) ===`)
  console.log(`Чтобы +15% едва стала значимой (интервал касается нуля): ~${nSig} зарплатных вакансий профессии`)
  console.log(`Чтобы цифре можно было ВЕРИТЬ (интервал ±~7%): ~${nUseful} зарплатных вакансий профессии`)

  console.log(`\n=== Надбавка ПО УРОВНЮ (отдельно junior/middle/senior) ===`)
  console.log(`Та же точность нужна В КАЖДОЙ из 3 грейдовых полос, а грейд известен лишь у ${Math.round(gradeCov * 100)}%.`)
  const totalPerLevel = Math.ceil((nUseful * 3) / gradeCov)
  console.log(`  → всего зарплатных вакансий профессии нужно ≈ ${totalPerLevel}`)

  console.log(`\nСЕЙЧАС есть: ${salaried.length} зарплатных за 180 дн.`)
  console.log(`Не хватает: для одной надёжной надбавки — в ~${Math.round(nUseful / salaried.length)} раз; для надбавки по уровням — в ~${Math.round(totalPerLevel / salaried.length)} раз.`)
  console.log(`(Оценка ОПТИМИСТИЧНАЯ: не учитывает, что навыки коррелируют между собой — в реальности нужно ещё больше.)`)
}
main().catch((e) => { console.error(e); process.exit(1) })
