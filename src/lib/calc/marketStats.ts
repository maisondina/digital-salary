/**
 * Расчёт зарплатного диапазона по рынку — методология v2.
 *
 * Главные отличия от старого baseMedianRub:
 *   1. Считаем НЕ одно число, а диапазон p25 / медиана / p75 — честный
 *      разброс рынка вместо ложно-точной цифры (METHODOLOGY.md → принцип №3).
 *   2. Два рынка (СНГ / международный) считаем РАЗДЕЛЬНО: у СНГ зарплата за
 *      месяц, у международного — за год; смешивать нельзя.
 *   3. Точка на вакансию — `salaryUsd` (готовое значение Hirify), а не
 *      реконструкция из вилки. Никакого ×0.35.
 *   4. Абсолютные границы рынка отсекают ошибки парсинга ДО расчёта
 *      (первое сито; второе, 3-SD, добавим вместе с регрессией на этапе 2).
 *
 * Все значения здесь — в USD. Конвертацию в ₽ и округление до 100 ₽ делает
 * слой показа (не зашиваем валюту в расчёт — см. multicurrency-принцип).
 */

import type { RawVacancy, Market } from '../sources/types'

/** Правдоподобные границы рынка (USD). Вне их — ошибка парсинга, отбрасываем. */
export const MARKET_BOUNDS: Record<Market, { min: number; max: number }> = {
  cis: { min: 300, max: 30_000 }, // месяц
  international: { min: 25_000, max: 1_000_000 }, // год
}

/** Период зарплаты по рынку — показываем пользователю явно. */
export const MARKET_PERIOD: Record<Market, 'month' | 'year'> = {
  cis: 'month',
  international: 'year',
}

/**
 * Порог достоверности: меньше — «недостаточно данных».
 * Снижен 30 → 5 (2026-05-30, решение Дины по рекомендации Hirify/Игоря).
 * Осознанный компромисс: на малой выборке медиана менее устойчива, поэтому
 * при выборке < 100 слой показа добавляет пометку «выборка небольшая».
 * См. METHODOLOGY.md → «Пороги мало данных» (история v2.1).
 */
export const MIN_MARKET_SAMPLE = 5

/** Ниже этого — медиану показываем с пометкой «выборка небольшая, точность ниже». */
export const SMALL_SAMPLE_NOTE_BELOW = 100

export interface MarketStats {
  market: Market
  period: 'month' | 'year'
  currency: 'USD'
  p25: number
  median: number
  p75: number
  /** Сколько вакансий вошло в расчёт (после границ выбросов). */
  sampleSize: number
  /** true, если sampleSize ≥ MIN_MARKET_SAMPLE — цифрам можно доверять. */
  sufficient: boolean
}

/**
 * Перцентиль по возрастающе отсортированному массиву (линейная интерполяция,
 * метод type-7 — как у numpy/Excel по умолчанию). Для p=50 совпадает с
 * обычной медианой (среднее двух центральных при чётной длине).
 */
export function percentile(sortedAsc: number[], p: number): number {
  const n = sortedAsc.length
  if (n === 0) return 0
  if (n === 1) return sortedAsc[0]
  const rank = (p / 100) * (n - 1)
  const lo = Math.floor(rank)
  const hi = Math.ceil(rank)
  if (lo === hi) return sortedAsc[lo]
  const frac = rank - lo
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * frac
}

/**
 * Посчитать диапазон зарплат по одному рынку.
 * Берёт только вакансии этого рынка с заданным `salaryUsd`, отсекает выбросы
 * по абсолютным границам рынка, считает p25/median/p75 в USD.
 */
export function computeMarketStats(vacancies: RawVacancy[], market: Market): MarketStats {
  const bounds = MARKET_BOUNDS[market]
  const points = vacancies
    .filter((v) => v.market === market && typeof v.salaryUsd === 'number')
    .map((v) => v.salaryUsd as number)
    .filter((usd) => usd >= bounds.min && usd <= bounds.max)
    .sort((a, b) => a - b)

  const sampleSize = points.length
  return {
    market,
    period: MARKET_PERIOD[market],
    currency: 'USD',
    p25: Math.round(percentile(points, 25)),
    median: Math.round(percentile(points, 50)),
    p75: Math.round(percentile(points, 75)),
    sampleSize,
    sufficient: sampleSize >= MIN_MARKET_SAMPLE,
  }
}
