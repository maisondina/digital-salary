/**
 * Спам-фильтр методологии.
 *
 * Применяется к вакансиям после `filterByRelevance` (того, что роль вообще
 * наша) и до расчёта медианы. Цель — выкинуть «ядовитые» записи, которые
 * технически попадают под профессию, но искажают цифры:
 *   - MLM/инфоцыганские посты с обещанием «300к за месяц без опыта»;
 *   - кадровые агентства, постящие чужие вакансии с прокачанной вилкой;
 *   - сверхкороткие записи без сути;
 *   - выбросы по зарплате: > 3 SD от медианы или < 0.3× медианы.
 *
 * Связь с методологией: см. METHODOLOGY.md → «Фильтрация спама и фейков».
 *
 * Архитектурно фильтр работает за два прохода:
 *
 *   1) Сначала текстовые/контекстные правила (без знания других вакансий) —
 *      `applyTextFilters`. Возвращает причину, если запись плохая.
 *   2) Потом статистические правила (с медианой и SD по выборке) —
 *      `applyStatFilters`. Считаем точку вилки в рублях по фикс-курсу,
 *      смотрим распределение, отсекаем хвосты.
 *
 * Валютная конвертация: только для арифметики фильтра, в исходные данные
 * её не записываем. Грубый курс задан в `FX_TO_RUB` — раз в полгода
 * подкручивать вручную, точность нам тут не нужна (мы не финансовый
 * сервис, а отсечка хвостов).
 */

import type { RawVacancy } from '../sources/types'

/**
 * Грубый курс к рублю на май 2026. Используется ТОЛЬКО для спам-фильтра
 * (оценка выбросов и сравнение с медианой). Реальная медиана по выборке
 * считается в RUB-подвыборке, валютные — параллельно, см. calc.
 */
export const FX_TO_RUB: Record<string, number> = {
  RUB: 1,
  USD: 90,
  USDT: 90,
  EUR: 100,
  KZT: 0.2,
  BYN: 28,
  UAH: 2.2,
}

/**
 * Что мы считаем «точкой» вилки для арифметики. Методология v2:
 *   point = (from + to) / 2  — СЕРЕДИНА вилки.
 * Середина нейтральна и объяснима одним предложением. Старая формула
 * `from + (to − from) × 0.35` смещала точку к низу вилки без обоснования —
 * удалена (см. METHODOLOGY.md → «Зарплата на одну вакансию», история v2).
 * Когда есть только одна граница — берём её КАК ЕСТЬ (без домножения:
 * домножение — то же необоснованное допущение). Когда вилки нет — null,
 * такая вакансия в расчёт (и в спам-фильтр) не попадает.
 */
export function salaryPointRub(v: RawVacancy): number | null {
  const { from, to, currency } = v.salary
  const fx = FX_TO_RUB[currency] ?? null
  if (fx === null) return null // экзотическая валюта — лучше выкинуть, чем гадать

  if (from !== null && to !== null) {
    return ((from + to) / 2) * fx
  }
  if (from !== null) return from * fx
  if (to !== null) return to * fx
  return null
}

/**
 * Кадровые агентства — НЕ работодатели вакансий. Их вилки часто
 * завышены или скопированы с других ресурсов. Маркеры в названии компании.
 */
const AGENCY_MARKERS = [
  'кадров',
  'кадровое',
  'рекрутинг',
  'рекрутмент',
  'recruitment',
  'recruiting',
  'подбор персонала',
  'hr-агент',
  'hr агент',
  'хедхант',
  'headhunt',
  'staffing',
  'персонал',
]

/**
 * MLM/инфоцыганские маркеры в тексте вакансии. Список не идеален и не
 * закрытый — пополняем по находкам. Сам факт совпадения = выкидываем.
 * Сравнение регистронезависимое, по подстроке.
 */
const MLM_MARKERS = [
  'сетевой маркетинг',
  'сетевой бизнес',
  'mlm',
  'пассивный доход',
  'инвестиции в крипту',
  'крипто-инвест',
  'обучи свою команду',
  'бизнес-партн',
  'свободный график без вложений',
  'без опыта от 200',
  'без опыта от 300',
  'без опыта 200 000',
  'без опыта 300 000',
  'доход от 200 тысяч в первый',
  'доход от 300 тысяч в первый',
  'построй свой бизнес',
  'создай свой бизнес',
  'наставник',
  'коуч-сессии',
  'инфобизнес',
  'выйти на доход 300',
  'выйти на доход 500',
]

const MIN_TEXT_LENGTH = 100 // методология: < 100 симв. = автогенерация
const SD_THRESHOLD = 3 // > 3 SD = выброс вверх
const LOWER_THRESHOLD_RATIO = 0.3 // < 0.3× медианы = выброс вниз (стажировки за еду)

export type DropReason =
  | 'short-text'
  | 'agency'
  | 'mlm'
  | 'no-salary-point'
  | 'sd-outlier-high'
  | 'sd-outlier-low'

export interface SpamDrop {
  vacancy: RawVacancy
  reason: DropReason
  /** Что именно сработало — для логов и аудита. */
  detail?: string
}

export interface SpamReport {
  kept: RawVacancy[]
  dropped: SpamDrop[]
}

function lc(s: string | null | undefined): string {
  return (s ?? '').toLowerCase()
}

function includesAny(text: string, markers: string[]): string | null {
  const t = text.toLowerCase()
  for (const m of markers) {
    if (t.includes(m)) return m
  }
  return null
}

/**
 * Контекстные правила: длина, агентство, MLM, наличие точки вилки.
 * Не требуют знания других вакансий, можно гонять на одиночной записи.
 */
function applyTextFilters(v: RawVacancy): SpamDrop | null {
  // 1) Слишком короткое описание → автогенерация или репост-однострочник.
  if ((v.text || '').length < MIN_TEXT_LENGTH) {
    return { vacancy: v, reason: 'short-text', detail: `len=${(v.text || '').length}` }
  }

  // 2) Кадровое агентство по названию работодателя.
  const agencyHit = includesAny(lc(v.employer), AGENCY_MARKERS)
  if (agencyHit) {
    return { vacancy: v, reason: 'agency', detail: agencyHit }
  }

  // 3) MLM/инфоцыгане — по тексту вакансии (включая заголовок).
  const mlmHit = includesAny(`${v.title}\n${v.text}`, MLM_MARKERS)
  if (mlmHit) {
    return { vacancy: v, reason: 'mlm', detail: mlmHit }
  }

  // 4) Не получили точку вилки — для медианы не годится.
  //    Это формальное требование расчёта, не «спам», но дальше по конвейеру
  //    запись всё равно бесполезна, удобнее отсеять здесь.
  if (salaryPointRub(v) === null) {
    return { vacancy: v, reason: 'no-salary-point', detail: `${v.salary.from}–${v.salary.to} ${v.salary.currency}` }
  }

  return null
}

function mean(xs: number[]): number {
  if (xs.length === 0) return 0
  let s = 0
  for (const x of xs) s += x
  return s / xs.length
}

function stdev(xs: number[]): number {
  if (xs.length < 2) return 0
  const m = mean(xs)
  let v = 0
  for (const x of xs) v += (x - m) * (x - m)
  return Math.sqrt(v / (xs.length - 1))
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/**
 * Статистические правила: выбросы по зарплате > 3 SD и < 0.3× медианы.
 * Считаем в RUB-эквиваленте по фикс-курсу.
 */
function applyStatFilters(vacancies: RawVacancy[]): SpamReport {
  if (vacancies.length === 0) return { kept: [], dropped: [] }

  const points = vacancies.map((v) => salaryPointRub(v)!)
  const med = median(points)
  const sd = stdev(points)
  // На очень маленькой выборке SD ненадёжен — лучше не отсекать ничего,
  // дождаться накопления данных. Иначе несколько случайных вакансий
  // могут «договориться» о ложной медиане и выкинуть здоровые.
  if (vacancies.length < 10 || sd === 0) {
    return { kept: vacancies, dropped: [] }
  }

  const upper = med + SD_THRESHOLD * sd
  const lower = med * LOWER_THRESHOLD_RATIO

  const kept: RawVacancy[] = []
  const dropped: SpamDrop[] = []
  for (let i = 0; i < vacancies.length; i++) {
    const v = vacancies[i]
    const p = points[i]
    if (p > upper) {
      dropped.push({
        vacancy: v,
        reason: 'sd-outlier-high',
        detail: `point≈${Math.round(p)}₽ > med+${SD_THRESHOLD}σ≈${Math.round(upper)}₽`,
      })
      continue
    }
    if (p < lower) {
      dropped.push({
        vacancy: v,
        reason: 'sd-outlier-low',
        detail: `point≈${Math.round(p)}₽ < 0.3×med≈${Math.round(lower)}₽`,
      })
      continue
    }
    kept.push(v)
  }
  return { kept, dropped }
}

/**
 * Полный спам-фильтр: контекстные правила → потом статистические.
 * Гоняется на массиве по одной профессии: для разных профессий медианы
 * разные, поэтому статистика по «всем подряд» не имеет смысла.
 */
export function filterSpam(vacancies: RawVacancy[]): SpamReport {
  const afterText: RawVacancy[] = []
  const dropped: SpamDrop[] = []

  for (const v of vacancies) {
    const drop = applyTextFilters(v)
    if (drop) dropped.push(drop)
    else afterText.push(v)
  }

  const statReport = applyStatFilters(afterText)
  return {
    kept: statReport.kept,
    dropped: [...dropped, ...statReport.dropped],
  }
}
