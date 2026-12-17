/** Приблизительная цена навыка = насколько В СРЕДНЕМ выше зарплата у вакансий с
 *  этим навыком (медиана с навыком / медиана профессии − 1). В процентах, поэтому
 *  рынки можно объединять. Временный диагностический скрипт. */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { filterByRelevance } from '../lib/filters/relevance'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import type { RawVacancy } from '../lib/sources/types'

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

async function run(prof: string) {
  const all = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const { kept } = filterByRelevance(all.map((v) => ({ ...v, profession: prof })))
  const conf: RawVacancy[] = []
  for (const v of kept) {
    const r = await classifyProfession({ cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null }, { cacheOnly: true })
    if (r.profession === prof) conf.push({ ...v, skills: [...new Set(v.skills.map((s) => lookupSkill(s)?.name).filter(Boolean) as string[])] })
  }
  const sal = conf.filter((v) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0)
  const baseMed = median(sal.map((v) => v.salaryUsd as number))
  // топ навыки по частоте
  const cnt = new Map<string, number>()
  for (const v of sal) for (const s of v.skills) cnt.set(s, (cnt.get(s) ?? 0) + 1)
  const top = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 9)
  console.log(`\n=== ${prof} === зарплатных ${sal.length}, медиана базы $${Math.round(baseMed)}`)
  for (const [name, n] of top) {
    const withS = median(sal.filter((v) => v.skills.includes(name)).map((v) => v.salaryUsd as number))
    const pct = Math.round((withS / baseMed - 1) * 100)
    console.log(`  ${name}: в среднем ${pct >= 0 ? '+' : ''}${pct}%  (n=${n})`)
  }
}

async function main() {
  for (const p of ['SMM-специалист', 'Таргетолог', 'Копирайтер']) await run(p)
}
main().catch((e) => { console.error(e); process.exit(1) })
