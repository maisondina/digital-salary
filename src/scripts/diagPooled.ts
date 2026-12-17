/** Проверка приблизительных надбавок (computeSkillAvgPremiums) по объединённой
 *  выборке всех профессий СНГ. Временный диагностический скрипт. */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { filterByRelevance } from '../lib/filters/relevance'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { computeSkillAvgPremiums } from '../lib/calc/skillPremiumAvg'
import type { RawVacancy } from '../lib/sources/types'

const PROFS = ['Копирайтер', 'Редактор', 'UX-редактор', 'Контент-маркетолог', 'Технический писатель', 'SMM-специалист', 'Таргетолог', 'SEO-специалист']

async function main() {
  const cis = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const intl = await readVacancies({ market: 'international', sinceDays: 180, withSalaryOnly: true })
  const all = [...cis, ...intl]
  const cand = new Map<string, RawVacancy>()
  for (const p of PROFS) for (const v of filterByRelevance(all.map((x) => ({ ...x, profession: p }))).kept) cand.set(`${v.source}/${v.sourceId}`, v)

  const pooled: RawVacancy[] = []
  for (const v of cand.values()) {
    const r = await classifyProfession({ cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null }, { cacheOnly: true })
    if (r.profession && PROFS.includes(r.profession) && typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0) {
      pooled.push({ ...v, profession: r.profession, skills: [...new Set(v.skills.map((s) => lookupSkill(s)?.name).filter(Boolean) as string[])] })
    }
  }
  const ci = pooled.filter((v) => v.market === 'cis').length
  console.log(`Объединённая выборка (оба рынка, с зарплатой): ${pooled.length} (СНГ ${ci}, межд. ${pooled.length - ci})`)
  const prem = computeSkillAvgPremiums(pooled)
  const sorted = [...prem.entries()].sort((a, b) => b[1].pct - a[1].pct)
  console.log(`Навыков с показываемой надбавкой: ${sorted.length}\n`)
  for (const [skill, p] of sorted) console.log(`  ${skill}: +${Math.round(p.pct * 100)}%  (n=${p.n})`)
}
main().catch((e) => { console.error(e); process.exit(1) })
