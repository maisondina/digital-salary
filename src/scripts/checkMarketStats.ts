/**
 * Самотест расчёта диапазона (marketStats). Без сети и без API — чистая
 * математика на известных входах. Запуск: npm run test-calc
 *
 * Методология требует тестов на расчёт медианы и формулу диапазона —
 * это они. Vitest в проект пока не ставим: хватает простых assert на tsx.
 */

import type { RawVacancy } from '../lib/sources/types'
import { percentile, computeMarketStats, MIN_MARKET_SAMPLE } from '../lib/calc/marketStats'

let failed = 0
function assert(name: string, got: unknown, expected: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(expected)
  console.log(`  ${ok ? '✅' : '❌'} ${name}${ok ? '' : `  получили ${JSON.stringify(got)}, ждали ${JSON.stringify(expected)}`}`)
  if (!ok) failed++
}

/** Мини-фабрика вакансии: для расчёта важны только market и salaryUsd. */
function v(market: 'cis' | 'international', salaryUsd: number | null): RawVacancy {
  return { market, salaryUsd } as unknown as RawVacancy
}

console.log('\n=== Тест percentile (type-7, линейная интерполяция) ===')
const s = [300, 1000, 2000, 3000]
assert('p50 = 1500', percentile(s, 50), 1500)
assert('p25 = 825', percentile(s, 25), 825)
assert('p75 = 2250', percentile(s, 75), 2250)
assert('пустой массив = 0', percentile([], 50), 0)
assert('один элемент = он сам', percentile([777], 25), 777)

console.log('\n=== Тест computeMarketStats: границы выбросов и период ===')
const cisSample = [
  v('cis', 300),
  v('cis', 1000),
  v('cis', 2000),
  v('cis', 3000),
  v('cis', 100), // < 300 → выброс, отбрасываем
  v('cis', 50_000), // > 30 000 → выброс (для СНГ), отбрасываем
  v('cis', null), // нет зарплаты → не считаем
  v('international', 120_000), // другой рынок → не считаем в cis
]
const cis = computeMarketStats(cisSample, 'cis')
assert('cis sampleSize = 4 (выбросы и чужие отсеяны)', cis.sampleSize, 4)
assert('cis median = 1500', cis.median, 1500)
assert('cis p25 = 825', cis.p25, 825)
assert('cis p75 = 2250', cis.p75, 2250)
assert('cis period = month', cis.period, 'month')
assert('cis sufficient = false (4 < 5)', cis.sufficient, false)

console.log('\n=== Тест международного рынка: другие границы ===')
const intlSample = [
  v('international', 50_000),
  v('international', 100_000),
  v('international', 150_000),
  v('international', 10_000), // < 25 000 → выброс для международного
  v('cis', 2000), // чужой рынок
]
const intl = computeMarketStats(intlSample, 'international')
assert('intl sampleSize = 3', intl.sampleSize, 3)
assert('intl median = 100000', intl.median, 100_000)
assert('intl period = year', intl.period, 'year')

console.log(`\n=== Тест порога достаточности (${MIN_MARKET_SAMPLE}) ===`)
const big = Array.from({ length: MIN_MARKET_SAMPLE }, () => v('cis', 1500))
assert(`ровно ${MIN_MARKET_SAMPLE} → sufficient = true`, computeMarketStats(big, 'cis').sufficient, true)
assert(`${MIN_MARKET_SAMPLE - 1} → sufficient = false`, computeMarketStats(big.slice(0, MIN_MARKET_SAMPLE - 1), 'cis').sufficient, false)

console.log('')
if (failed > 0) {
  console.error(`❌ Провалено проверок: ${failed}`)
  process.exit(1)
}
console.log('✅ Все проверки расчёта прошли.\n')
