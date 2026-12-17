/**
 * Место в вилке рынка — как навыки превращаются в зарплату (METHODOLOGY.md → «Место в вилке рынка»).
 *
 * Почему так. Вакансий с зарплатой у профессии 14–200. Этого хватает, чтобы надёжно оценить вилку рынка
 * (нижнюю четверть, медиану, верхнюю четверть), но не цену каждого отдельного навыка: регрессия 9 июня 2026
 * дала разброс больше самих надбавок. Поэтому навыки не «прибавляют рубли», а двигают человека по вилке:
 *
 *   без навыков         → старт: 25-й перцентиль (так платят нижней четверти вакансий);
 *   все навыки на 3★    → верх рынка: 75-й перцентиль (так платят верхней четверти);
 *   между ними          → доля пути = Σ (частота навыка × уровень) / Σ частот всех навыков.
 *
 * Частота — доля вакансий профессии, где навык требуют: чем чаще его просят, тем сильнее он двигает итог.
 * Уровень: 1★ — треть пути навыка, 2★ — две трети, 3★ — весь путь.
 * Итог не может быть выше верха рынка и ниже старта, а прибавки на карточках складываются ровно в итог.
 */

export type Level = 'basic' | 'confident' | 'expert'

export const LEVEL_SHARE: Record<Level, number> = { basic: 1 / 3, confident: 2 / 3, expert: 1 }

export interface MarketBand {
  start: number // 25-й перцентиль
  top: number // 75-й перцентиль
}

export interface WeightedSkill {
  id: string
  frequency: number
}

export function roundTo100(x: number): number {
  return Math.round(x / 100) * 100
}

function totalWeight(all: WeightedSkill[]): number {
  return all.reduce((s, k) => s + Math.max(k.frequency, 0), 0)
}

/** Сколько рублей даёт навык этого уровня — для подсказки над звездой и карточки. */
export function skillStep(band: MarketBand, all: WeightedSkill[], skillId: string, level: Level): number {
  const w = totalWeight(all)
  const skill = all.find((s) => s.id === skillId)
  if (!skill || w <= 0 || band.top <= band.start) return 0
  return roundTo100(((band.top - band.start) * Math.max(skill.frequency, 0) * LEVEL_SHARE[level]) / w)
}

/** Итоговая зарплата по выбранным навыкам. */
export function positionSalary(band: MarketBand, all: WeightedSkill[], selected: Record<string, Level | null | undefined>): number {
  const w = totalWeight(all)
  if (w <= 0 || band.top <= band.start) return roundTo100(band.start)
  let share = 0
  for (const s of all) {
    const lvl = selected[s.id]
    if (lvl) share += (Math.max(s.frequency, 0) * LEVEL_SHARE[lvl]) / w
  }
  share = Math.min(Math.max(share, 0), 1)
  return roundTo100(band.start + (band.top - band.start) * share)
}
