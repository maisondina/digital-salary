/** Модель экрана калькулятора v5 и вся его арифметика. Данные — src/data/screen.json. */

export type MarketKey = 'ru' | 'us'
export type Band = 'junior' | 'middle' | 'senior'

export interface ProfessionData {
  /** Все вакансии профессии, с зарплатой и без. */
  vacancies: number
  /** Зарплаты по возрастанию: Россия — рубли в месяц, США — доллары в год. */
  pay: number[]
  /** Навыки по убыванию спроса; count — в скольких вакансиях встречается. */
  skills: Array<{ name: string; count: number; payMedian?: number | null; payCount?: number }>
  /** Навыки каждой вакансии номерами из skills; −1 — нужен навык вне списка. */
  needs: number[][]
  levels: Array<{ band: Band; median: number; count: number }>
}

export interface ScreenData {
  updatedAt: string
  windowDays: number
  fxDate: string
  markets: Record<MarketKey, Record<string, ProfessionData>>
}

/** Меньше зарплат — цифры не показываем (решение Дины 30.05.2026). */
export const MIN_SAMPLE = 5
/** Меньше вакансий — говорим «4 из 7», а не «57%»: процент выглядел бы точнее, чем есть. */
export const PERCENT_FROM = 30

export function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Сколько вакансий платят меньше суммы. */
export function paysLess(pay: number[], amount: number): number {
  return pay.filter((x) => x < amount).length
}

/** Сколько вакансий закрыты навыками целиком. */
export function fits(needs: number[][], have: Set<number>): number {
  return needs.filter((n) => n.every((i) => have.has(i))).length
}

/** Какой навык добавит больше всего вакансий к уже выбранным. */
export function nextSkills(needs: number[][], have: Set<number>, total: number, top = 3): Array<{ index: number; gain: number }> {
  const now = fits(needs, have)
  const out: Array<{ index: number; gain: number }> = []
  for (let i = 0; i < total; i++) {
    if (!have.has(i)) out.push({ index: i, gain: fits(needs, new Set([...have, i])) - now })
  }
  return out.filter((x) => x.gain > 0).sort((a, b) => b.gain - a.gain).slice(0, top)
}

export interface Scale {
  max: number
  step: number
  ticks: number[]
}

/** Правый край шкалы — круглое число чуть выше почти всех зарплат; редкие гиганты встают в крайний столбик. */
export function scaleFor(pay: number[]): Scale {
  const p97 = pay[Math.floor((pay.length - 1) * 0.97)] ?? 0
  const tick = [10_000, 25_000, 50_000, 100_000, 200_000, 500_000].find((t) => p97 / t <= 4.5) ?? 1_000_000
  const max = Math.ceil((p97 * 1.02) / tick) * tick
  return { max, step: tick / 50 >= 1000 ? 1000 : 500, ticks: Array.from({ length: Math.round(max / tick) + 1 }, (_, i) => i * tick) }
}

/** Сколько точек в каждом столбике шкалы. */
export function columns(pay: number[], max: number, n: number): number[][] {
  const cols: number[][] = Array.from({ length: n }, () => [])
  for (const x of pay) cols[Math.min(n - 1, Math.floor((x / max) * n))].push(x)
  return cols
}
