/** Классификация МЕЖДУНАРОДНЫХ зарплатных вакансий (прогрев кэша классификатора),
 *  чтобы расчёт надбавок шёл по обоим рынкам. Кэш флашится по ходу — можно
 *  запускать повторно, прогресс накапливается. Временный/служебный скрипт. */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { filterByRelevance } from '../lib/filters/relevance'
import { classifyProfession, flushClassifierCache } from '../lib/extractors/classifyProfession'
import type { RawVacancy } from '../lib/sources/types'

const PROFS = ['Копирайтер', 'Редактор', 'UX-редактор', 'Контент-маркетолог', 'Технический писатель', 'SMM-специалист', 'Таргетолог', 'SEO-специалист']

async function main() {
  // Только зарплатные (для надбавок) — меньше запросов к OpenAI.
  const all = await readVacancies({ market: 'international', sinceDays: 180, withSalaryOnly: true })
  const cand = new Map<string, RawVacancy>()
  for (const p of PROFS) for (const v of filterByRelevance(all.map((x) => ({ ...x, profession: p }))).kept) cand.set(`${v.source}/${v.sourceId}`, v)
  const list = [...cand.values()]
  console.log(`Международных зарплатных кандидатов: ${list.length}`)

  let idx = 0, done = 0
  const dist: Record<string, number> = {}
  async function worker() {
    while (idx < list.length) {
      const v = list[idx++]
      try {
        const r = await classifyProfession({ cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null })
        if (r.profession) dist[r.profession] = (dist[r.profession] ?? 0) + 1
      } catch { /* пропускаем */ }
      if (++done % 100 === 0) { flushClassifierCache(); console.log(`  …${done}/${list.length}`) }
    }
  }
  await Promise.all(Array.from({ length: 24 }, worker))
  flushClassifierCache()
  console.log('Готово. Распределение по профессиям:', JSON.stringify(dist))
}
main().catch((e) => { console.error(e); process.exit(1) })
