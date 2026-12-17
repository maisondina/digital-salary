/**
 * Резюмируемый раннер классификации БЭКЛОГА копилки.
 *
 * Зачем: в копилке ~6165 вакансий, а классифицировано всего ~23%. Остальные
 * лежат сырыми и не участвуют в расчётах. Этот скрипт догоняет необработанные:
 * сканирует копилку, берёт те, которых нет в кэше классификатора, и гонит их
 * через OpenAI пачкой с параллелизмом. Кэш на диске → каждый запуск продолжает
 * с того места, где прошлый остановился (в т. ч. если его оборвал лимит времени).
 *
 * Запуск:
 *   npx tsx src/scripts/classifyBacklog.ts --market cis --limit 250 --conc 15
 *   npx tsx src/scripts/classifyBacklog.ts --market international --limit 300 --conc 18
 * Флаги: --market cis|international (по умолч. cis), --limit N новых/запуск,
 *        --conc C параллельных запросов, --days окно (по умолч. 400 = всё).
 */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { classifyProfession, flushClassifierCache, classifierCacheSize } from '../lib/extractors/classifyProfession'
import type { RawVacancy, Market } from '../lib/sources/types'

const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def
}
const market = arg('--market', 'cis') as Market
const limit = parseInt(arg('--limit', '250'), 10)
const conc = parseInt(arg('--conc', '15'), 10)
const days = parseInt(arg('--days', '400'), 10)

const MISS_REASON = 'не в кэше (режим cache-only)'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Ретрай при rate limit (429): подождать и повторить, чтобы не терять вакансию.
async function classifyWithRetry(input: ReturnType<typeof inp>, tries = 5) {
  for (let i = 0; i < tries; i++) {
    try {
      return await classifyProfession(input, {})
    } catch (e) {
      const m = (e as Error).message
      if (m.includes('429') && i < tries - 1) {
        await sleep(1500 * (i + 1) + Math.random() * 700)
        continue
      }
      throw e
    }
  }
  throw new Error('unreachable')
}
const inp = (v: RawVacancy) => ({
  cacheKey: `${v.source}/${v.sourceId}`,
  title: v.title,
  text: v.text,
  skills: v.skills,
  grade: v.grade ?? null,
})

async function main() {
  const t0 = Date.now()
  console.log(`Читаю копилку: market=${market}, окно=${days}д …`)
  const vacs = await readVacancies({ market, sinceDays: days, withSalaryOnly: false })
  console.log(`Прочитано ${vacs.length}. Кэш классификатора сейчас: ${classifierCacheSize()} записей.`)

  // Сканируем все, собираем некэшированные (cacheOnly — быстро, без сети).
  const todo: RawVacancy[] = []
  for (const v of vacs) {
    const r = await classifyProfession(inp(v), { cacheOnly: true })
    if (r.reason === MISS_REASON) todo.push(v)
  }
  console.log(`Необработанных (нет в кэше): ${todo.length}. Обработаю за этот запуск: ${Math.min(limit, todo.length)}.`)
  if (todo.length === 0) {
    console.log('✅ Бэклог по этому рынку уже разобран.')
    return
  }

  const batch = todo.slice(0, limit)
  let idx = 0,
    done = 0,
    errs = 0
  const byProf: Record<string, number> = {}

  async function worker() {
    while (idx < batch.length) {
      const v = batch[idx++]
      try {
        const r = await classifyWithRetry(inp(v))
        done++
        const p = r.profession ?? 'null/др.'
        byProf[p] = (byProf[p] ?? 0) + 1
      } catch (e) {
        errs++
        if (errs <= 3) console.warn(`  ошибка: ${(e as Error).message.slice(0, 120)}`)
      }
      if (done > 0 && done % 25 === 0) {
        flushClassifierCache()
        process.stdout.write(`  …обработано ${done}/${batch.length}\r`)
      }
    }
  }

  await Promise.all(Array.from({ length: conc }, () => worker()))
  flushClassifierCache()

  const sec = Math.round((Date.now() - t0) / 1000)
  console.log(`\n✅ Готово за ${sec}с. Классифицировано ново: ${done}, ошибок: ${errs}.`)
  console.log(`Из них по профессиям: ${JSON.stringify(byProf)}`)
  console.log(`Кэш классификатора теперь: ${classifierCacheSize()} записей.`)
  console.log(`Осталось необработанных по ${market}: ~${todo.length - done}.`)
}
main().catch((e) => {
  flushClassifierCache()
  console.error(e)
  process.exit(1)
})
