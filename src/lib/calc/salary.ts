// Расчёт итоговой зарплаты по выбранным навыкам.
// Методология — METHODOLOGY.md, раздел «Как навыки складываются в итог».

export type Level = 'basic' | 'confident' | 'expert'

/** Доля цены навыка для уровня владения: 1 звезда — 30 %, 2 — 60 %, 3 — 100 %. */
export const LEVEL_SHARE: Record<Level, number> = {
  basic: 0.3,
  confident: 0.6,
  expert: 1,
}

/**
 * Каждый следующий навык (по убыванию вклада) учитывается с весом вдвое меньше предыдущего:
 * 1, 0.5, 0.25… Навыки в вакансиях встречаются вместе, поэтому разница медиан
 * «с навыком / без» у них во многом общая, и простая сумма считает её несколько раз.
 */
export const OVERLAP_DECAY = 0.5

/** Округление до 100 ₽ — только на финальном шаге. */
export function roundTo100(value: number): number {
  return Math.round(value / 100) * 100
}

/**
 * Цена навыка в процентах от медианы, на которой её измерили.
 * Рубли из данных посчитаны по всей выборке, поэтому для Москвы и Петербурга
 * переводим их в долю и применяем к медиане выбранного города.
 */
export function premiumShare(impactRub: number, measuredOnMedian: number): number {
  if (measuredOnMedian <= 0 || impactRub <= 0) return 0
  return impactRub / measuredOnMedian
}

/** Цена навыка в рублях для выбранного города и уровня — для подсказок над звёздами. */
export function skillPriceForRegion(
  expertImpactRub: number,
  level: Level,
  measuredOnMedian: number,
  regionMedian: number,
): number {
  return roundTo100(regionMedian * premiumShare(expertImpactRub, measuredOnMedian) * LEVEL_SHARE[level])
}

export interface TotalOptions {
  /** Вес каждого следующего навыка. 1 — цены уже посчитаны с учётом пересечений (регрессия). */
  decay?: number
  /** Потолок итога — 90-й перцентиль зарплат в городе. */
  cap?: number
}

/**
 * Итоговая зарплата.
 * @param regionMedian медиана выбранного города
 * @param measuredOnMedian медиана выборки, на которой считались цены навыков
 * @param selected цены выбранных навыков на экспертном уровне (₽) и выбранный уровень
 */
export function totalSalary(
  regionMedian: number,
  measuredOnMedian: number,
  selected: { expertImpactRub: number; level: Level }[],
  options: TotalOptions = {},
): number {
  const decay = options.decay ?? OVERLAP_DECAY
  const shares = selected
    .map((s) => premiumShare(s.expertImpactRub, measuredOnMedian) * LEVEL_SHARE[s.level])
    .filter((x) => x > 0)
    .sort((a, b) => b - a)

  let multiplier = 1
  if (decay === 1) {
    // Цены уже «при прочих равных»: складываем доли, чтобы прибавки на карточках сходились с итогом
    multiplier = 1 + shares.reduce((a, b) => a + b, 0)
  } else {
    shares.forEach((share, i) => {
      multiplier *= 1 + share * Math.pow(decay, i)
    })
  }

  let total = regionMedian * multiplier
  if (options.cap && options.cap > regionMedian) total = Math.min(total, options.cap)
  return roundTo100(total)
}
