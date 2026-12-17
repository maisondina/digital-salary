/**
 * РЕАБИЛИТИРОВАННАЯ «первая схема» цены навыка (база навыка × множитель уровня),
 * но с двумя обоснованиями данными вместо «с потолка» (см. HANDOFF, 9 июня 2026):
 *
 *   1) Множители уровней — из РЕАЛЬНОЙ грейд-лестницы профессии (медианы
 *      junior/middle/senior), а не выдуманные 0.3/0.6/1.0. Если по полосам мало
 *      данных — запасные 0.5/0.75/1.0.
 *   2) Базовая премия навыка — устойчивая нормированная «в среднем по рынку»
 *      (считается снаружи, в skillPremiumAvg / по профессии для гетерогенных).
 *
 * Комбинация набора навыков:
 *   - убывающая отдача (навыки коррелируют → нельзя просто складывать):
 *     самый большой вклад учитывается полностью, следующий вдвое слабее, и т. д.;
 *   - потолок-страховка, чтобы «ориентир» не уезжал в абсурд. ВАЖНО: потолок
 *     высокий (0.8) и в реальных наборах почти не срабатывает, потому что
 *     убывающая отдача и так сходится. Поэтому уровни ВСЕГДА двигают цифру
 *     (старый потолок 0.4 насыщался рано — два сильных навыка упирались в него,
 *     и звёзды переставали влиять; это и чиним).
 *
 * Всё — ОРИЕНТИР «в среднем по рынку», не гарантия лично пользователю.
 */

export type Level = 'basic' | 'confident' | 'expert'

export interface LevelMultipliers {
  basic: number
  confident: number
  expert: number
}

/** Потолок-страховка для суммарной надбавки (доля). Высокий: в реале не упираемся. */
export const COMBINE_CAP = 0.8

/** Минимум вакансий в грейд-полосе, чтобы доверять её медиане для множителей. */
export const GRADE_BAND_MIN = 8

const round2 = (x: number) => Math.round(x * 100) / 100

/**
 * Множители уровней из грейд-лестницы профессии (senior = 1.0).
 * Если какая-то полоса тонкая (< GRADE_BAND_MIN) или нет senior-медианы —
 * откатываемся на запасные 0.5/0.75/1.0 (честный, но не выдуманный-под-навык
 * порядок «чем выше уровень — тем больше вклад»).
 */
export function gradeLadderMultipliers(
  med: { junior: number; middle: number; senior: number },
  n: { junior: number; middle: number; senior: number },
): LevelMultipliers {
  const enough = n.junior >= GRADE_BAND_MIN && n.middle >= GRADE_BAND_MIN && n.senior >= GRADE_BAND_MIN
  if (enough && med.senior > 0) {
    // Зажимаем в [0.2, 1], чтобы кривая лестница (мало данных) не давала дичь.
    const clamp = (x: number) => Math.max(0.2, Math.min(1, x))
    return {
      basic: round2(clamp(med.junior / med.senior)),
      confident: round2(clamp(med.middle / med.senior)),
      expert: 1,
    }
  }
  return { basic: 0.5, confident: 0.75, expert: 1 }
}

/**
 * Комбинированная надбавка за набор навыков (каждый вклад = премия × множитель
 * уровня) с убывающей отдачей и мягко срабатывающим потолком.
 * @param contribs вклады навыков (доли, уже домноженные на множитель уровня).
 * @returns суммарная надбавка (доля): 0.42 = +42 %.
 */
export function combineSkillPremiums(contribs: number[], cap = COMBINE_CAP): number {
  const eff = contribs.filter((c) => c > 0).sort((a, b) => b - a)
  let total = 0
  for (let i = 0; i < eff.length; i++) total += eff[i] * Math.pow(0.5, i)
  return Math.min(total, cap)
}

export interface SelectedSkill {
  /** Базовая премия навыка (доля, ≥ 0). Для профессии или общая. */
  premiumPct: number
  /** Выбранный пользователем уровень владения. */
  level: Level
}

/**
 * Итоговая личная оценка: база профессии, скорректированная набором навыков с
 * уровнями. Возвращает и саму цифру, и суммарную надбавку (для подписи).
 */
export function personalEstimate(
  baseSalary: number,
  selected: SelectedSkill[],
  mult: LevelMultipliers,
): { total: number; upliftPct: number } {
  const contribs = selected.map((s) => Math.max(0, s.premiumPct) * mult[s.level])
  const uplift = combineSkillPremiums(contribs)
  const total = Math.round((baseSalary * (1 + uplift)) / 100) * 100
  return { total, upliftPct: uplift }
}
