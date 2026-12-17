/**
 * Расчётный модуль: медианы, salary_impact навыков, remote_share.
 *
 * Все числа здесь — в рублях. Если на вход приходит RawVacancy в валюте,
 * она нормализуется в рубли по фикс-курсу из `FX_TO_RUB` (см. spam.ts).
 * Это сознательное упрощение для v1.0: подавляющее большинство наших
 * вакансий в RUB, валютные пересчитываются для участия в одной медиане.
 *
 * Округление до 100 ₽ — главное УТП проекта. Принцип: округляем только
 * на финальном шаге (когда число уходит наружу), не в промежуточных
 * вычислениях. Это уменьшает накопление ошибок и сохраняет точность
 * salary_impact (мы вычитаем медианы, потом округляем разность).
 *
 * См. METHODOLOGY.md → «Расчёт salary_impact», «Округление».
 */

import type { RawVacancy } from '../sources/types'
import { FX_TO_RUB, salaryPointRub } from '../filters/spam'

/** Финальное округление зарплаты до сотен. Только на выходе. */
export function roundToHundred(value: number): number {
  return Math.round(value / 100) * 100
}

/** Медиана массива чисел. NaN-безопасная: для пустого массива → 0. */
export function median(numbers: number[]): number {
  if (numbers.length === 0) return 0
  const sorted = [...numbers].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Доля вакансий с удалёнкой. 0..1. Возвращает null, если выборка пустая —
 * иначе при сборке JSON получим бессмысленный 0%.
 */
export function remoteShare(vacancies: RawVacancy[]): number | null {
  if (vacancies.length === 0) return null
  const remoteCount = vacancies.reduce((s, v) => s + (v.location.remote ? 1 : 0), 0)
  return remoteCount / vacancies.length
}

/**
 * Базовая «российская» медиана по выборке. В v1.0 без региональной
 * разбивки — считаем по всей выборке.
 */
export function baseMedianRub(vacancies: RawVacancy[]): number {
  const points = vacancies
    .map((v) => salaryPointRub(v))
    .filter((p): p is number => p !== null)
  return median(points)
}

// ============================================
// НАВЫКИ
// ============================================

/**
 * Чтобы посчитать salary_impact, надо знать, для каждого навыка две
 * медианы: «среди вакансий с навыком» и «среди вакансий без». Skill-set
 * у нас приходит из двух мест: skills-чипов Habr и LLM-extractor'a
 * Telegram. Нормализуем сравнение по lowercase, но в выводе сохраняем
 * исходное написание (то, как чаще встречается).
 */

function normalizeSkill(s: string): string {
  return s.trim().toLowerCase()
}

interface SkillStat {
  /** Канонический вариант названия — самый частый исходный. */
  name: string
  /** Сколько вакансий упомянуло этот навык. */
  count: number
  /** Разница медианы. Может быть отрицательной. */
  salary_impact: number
  /** Доля вакансий с этим навыком (0..1). Для будущей автосортировки. */
  frequency: number
}

/**
 * Минимальные пороги показа навыка (методология):
 *   - абсолютный минимум: 10 упоминаний;
 *   - относительный минимум: 3% выборки.
 * Навыки с salary_impact < 1000 ₽ не показываем — разница незначима.
 */
const MIN_SKILL_ABS = 10
const MIN_SKILL_FREQ = 0.03
const MIN_IMPACT = 1000

/**
 * Анализ навыков по выборке. Возвращает положительные навыки с
 * посчитанным salary_impact и частотой, отсортированные по частоте.
 *
 * Почему по частоте, а не по impact: методология «самые популярные
 * сверху» — мы хотим показать пользователю те навыки, которые реально
 * востребованы рынком, а не редкие выбросы с большой прибавкой.
 */
export function analyzeSkills(vacancies: RawVacancy[]): SkillStat[] {
  if (vacancies.length === 0) return []

  // 1) Собираем карту «нормализованное имя → {samples[], count, salaries[]}».
  //    samples — все исходные написания, для выбора канонического.
  const map = new Map<
    string,
    { samples: string[]; salaries: number[] }
  >()

  // Заодно подготовим массив «salaryPoint, skills lowercased» по каждой
  // вакансии, чтобы потом быстро считать «без этого навыка».
  const perVacancy: Array<{ point: number; skills: Set<string> }> = []
  for (const v of vacancies) {
    const point = salaryPointRub(v)
    if (point === null) continue
    const skills = new Set<string>()
    for (const raw of v.skills) {
      const key = normalizeSkill(raw)
      if (!key) continue
      skills.add(key)
      const entry = map.get(key) ?? { samples: [], salaries: [] }
      entry.samples.push(raw)
      entry.salaries.push(point)
      map.set(key, entry)
    }
    perVacancy.push({ point, skills })
  }

  const total = perVacancy.length
  if (total === 0) return []

  // 2) Медиана по «всем» — нужна для расчёта «без этого навыка», когда
  //    проще не пересчитывать. Но честнее посчитать medianWithout для
  //    каждого навыка отдельно, и мы это и делаем — O(K*N) терпимо.

  const result: SkillStat[] = []
  for (const [key, entry] of map.entries()) {
    const count = entry.salaries.length
    if (count < MIN_SKILL_ABS) continue
    const freq = count / total
    if (freq < MIN_SKILL_FREQ) continue

    const without: number[] = []
    for (const pv of perVacancy) {
      if (!pv.skills.has(key)) without.push(pv.point)
    }

    const medianWith = median(entry.salaries)
    const medianWithout = median(without)
    const impact = medianWith - medianWithout
    if (impact < MIN_IMPACT) continue

    // Канонический вариант имени — самый частый исходный.
    const counter = new Map<string, number>()
    for (const s of entry.samples) counter.set(s, (counter.get(s) ?? 0) + 1)
    let bestName = entry.samples[0]
    let bestN = 0
    for (const [name, n] of counter) {
      if (n > bestN) {
        bestN = n
        bestName = name
      }
    }

    result.push({
      name: bestName,
      count,
      salary_impact: impact, // в рублях, без округления — округлим в updateData
      frequency: freq,
    })
  }

  // Сортируем по частоте (популярность), как и просит методология.
  result.sort((a, b) => b.frequency - a.frequency)
  return result
}

export type { SkillStat }
export { salaryPointRub, FX_TO_RUB }
