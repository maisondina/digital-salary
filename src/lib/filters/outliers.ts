/**
 * Фильтр выбросов по зарплате для расчётного слоя.
 *
 * Зачем: при рефакторинге на пайплайн копилки (buildVitrina → computeProfession)
 * потерялся спам/выброс-фильтр — его звал только старый updateData.ts. Из-за
 * этого в медианы, премии навыков и грейд-полосы протекали мусорные вакансии
 * (например, «копирайтер» с зарплатой 8.3 млн ₽/мес — почти наверняка годовая
 * сумма или опечатка). Медиану такие точки почти не двигают, но премии и
 * грейд-лестницу (где подвыборки крошечные) портят сильно, и на витрине
 * вылезает «макс 12 825k₽». Методология (METHODOLOGY.md → «Спам-фильтр»)
 * предписывает их резать — этот модуль возвращает отсечку в новый пайплайн.
 *
 * Правило (только по зарплате, остальной спам — отдельно в filters/spam.ts):
 *   1) абсолютные границы рынка (ниже = «за еду»/ошибка, выше = годовая/мусор);
 *   2) 3σ по ЛОГАРИФМУ зарплаты — зарплаты лог-нормальные, поэтому выброс
 *      ищем в логарифме (иначе верхний хвост всегда «виноват»). Применяем,
 *      только когда точек хватает на оценку разброса (≥ 8).
 *
 * ВАЖНО: вакансии БЕЗ зарплаты не трогаем — они нужны для спроса (популярности
 * навыков). Фильтр чистит только денежную часть.
 */

import type { RawVacancy, Market } from '../sources/types'

/** Абсолютные границы месячной (СНГ) / годовой (межд.) зарплаты в USD. Грубые — для отсева мусора. */
export const ABS_SALARY_BOUNDS: Record<Market, { min: number; max: number }> = {
  cis: { min: 100, max: 12_000 }, // ≈ 9 500 … 1 140 000 ₽/мес при курсе 95
  international: { min: 1_000, max: 600_000 }, // годовые, широкий коридор
}

/** Минимум точек с зарплатой, при котором включаем 3σ-отсечку. */
export const OUTLIER_MIN_FOR_SD = 8

export interface OutlierResult {
  kept: RawVacancy[]
  dropped: RawVacancy[]
}

const hasSalary = (v: RawVacancy) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0

/**
 * Убрать зарплатные выбросы из набора вакансий ОДНОЙ профессии (3σ считается
 * по этому набору). Вакансии без зарплаты сохраняются как есть.
 */
export function filterSalaryOutliers(vacancies: RawVacancy[], market: Market = 'cis'): OutlierResult {
  const bounds = ABS_SALARY_BOUNDS[market] ?? ABS_SALARY_BOUNDS.cis
  const salaried = vacancies.filter(hasSalary)
  const noSalary = vacancies.filter((v) => !hasSalary(v))

  // 1) Абсолютные границы рынка.
  const inAbs = salaried.filter((v) => (v.salaryUsd as number) >= bounds.min && (v.salaryUsd as number) <= bounds.max)
  const outAbs = salaried.filter((v) => (v.salaryUsd as number) < bounds.min || (v.salaryUsd as number) > bounds.max)

  // 2) 3σ по логарифму — только если набралось достаточно точек.
  let kept = inAbs
  let out3: RawVacancy[] = []
  if (inAbs.length >= OUTLIER_MIN_FOR_SD) {
    const logs = inAbs.map((v) => Math.log(v.salaryUsd as number))
    const mean = logs.reduce((a, b) => a + b, 0) / logs.length
    const sd = Math.sqrt(logs.reduce((a, b) => a + (b - mean) ** 2, 0) / logs.length)
    if (sd > 0) {
      kept = inAbs.filter((v) => Math.abs(Math.log(v.salaryUsd as number) - mean) <= 3 * sd)
      out3 = inAbs.filter((v) => Math.abs(Math.log(v.salaryUsd as number) - mean) > 3 * sd)
    }
  }

  return { kept: [...kept, ...noSalary], dropped: [...outAbs, ...out3] }
}
