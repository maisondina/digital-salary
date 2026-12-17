/** Проверка: даёт ли максимум данных (180 дн., весь набор без дробления по грейдам)
 *  достоверные надбавки за навык. Временный диагностический скрипт. */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { filterByRelevance } from '../lib/filters/relevance'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { skillPremiums } from '../lib/calc/regression'
import type { RawVacancy } from '../lib/sources/types'

async function run(prof: string) {
  const all = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const { kept } = filterByRelevance(all.map((v) => ({ ...v, profession: prof })))
  const confirmed: RawVacancy[] = []
  for (const v of kept) {
    const r = await classifyProfession({ cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null }, { cacheOnly: true })
    if (r.profession === prof) confirmed.push({ ...v, skills: [...new Set(v.skills.map((s) => lookupSkill(s)?.name).filter(Boolean) as string[])] })
  }
  const salaried = confirmed.filter((v) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0)
  const reg = skillPremiums(salaried, { reportMin: 5 })
  console.log(`\n=== ${prof} === зарплатных за 180 дн.: ${salaried.length}; регрессия: ${reg.ok ? 'ok' : 'НЕ сошлась — ' + reg.reason}`)
  if (reg.ok) {
    const sig = reg.premiums.filter((p) => p.significant)
    console.log(`Значимых надбавок: ${sig.length} из ${reg.premiums.length} навыков-предикторов`)
    for (const p of reg.premiums.slice(0, 10)) {
      console.log(`  ${p.significant ? '✓' : ' '} ${p.skill}: +${Math.round(p.pct * 100)}% (интервал ${Math.round(p.pctLow * 100)}…${Math.round(p.pctHigh * 100)}%, n=${p.count})`)
    }
  }
}

async function main() {
  for (const p of ['SMM-специалист', 'Таргетолог', 'Копирайтер']) await run(p)
}
main().catch((e) => { console.error(e); process.exit(1) })
