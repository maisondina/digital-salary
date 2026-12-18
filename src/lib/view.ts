/**
 * Общая модель экрана калькулятора для обоих рынков (СНГ — рубли в месяц,
 * мир — доллары в год). Экран ничего не считает сам, кроме итога по выбранным
 * навыкам: всё остальное приходит из витрины.
 */

export interface Premium {
  /** Надбавка в долях: 0,17 = вакансии с навыком платят на 17 % больше. */
  pct: number
  low: number
  high: number
  vacancies: number
  employers: number
}

export interface SkillView {
  id: string
  name: string
  /** Доля вакансий профессии, где навык требуется (0..1). */
  frequency: number
  /** Подтверждённая надбавка или null — влияние на зарплату не подтверждено. */
  premium: Premium | null
}

export interface ProfessionView {
  name: string
  p25: number
  median: number
  p75: number
  /** Вакансий с зарплатой, по которым посчитана вилка. */
  sample: number
  /** Доля вакансий с удалёнкой (0..1) или null. */
  remoteShare: number | null
  skills: SkillView[]
  updatedAt: string
  source: string
  /** За сколько дней собраны вакансии. */
  windowDays: number
}

/**
 * Оценка по выбранным навыкам. Надбавки получены одной регрессией по
 * логарифму зарплаты, поэтому складываются умножением, а не сложением
 * рублей (ошибка 17.12.2026 — сложение раздувало итог до +142 %).
 * Невыбранные и неподтверждённые навыки на оценку не влияют.
 */
export function estimate(p: ProfessionView, selected: Set<string>, roundTo: number) {
  let mid = 1
  let low = 1
  let high = 1
  const used: SkillView[] = []
  for (const s of p.skills) {
    if (!selected.has(s.id) || !s.premium) continue
    mid *= 1 + s.premium.pct
    low *= 1 + s.premium.low
    high *= 1 + s.premium.high
    used.push(s)
  }
  const r = (n: number) => Math.round(n / roundTo) * roundTo
  return { value: r(p.median * mid), low: r(p.median * low), high: r(p.median * high), used }
}
