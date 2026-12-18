/**
 * Дедупликация вакансий.
 *
 * Две задачи:
 *
 * 1) Внутри источника — гарантировать UNIQUE(source, sourceId). У нас нет
 *    БД, но коннекторы и так возвращают уникальные id; здесь мы лишь
 *    защищаемся на стыке, если два прохода/каналу выдали одно и то же.
 *
 * 2) Между источниками — fuzzy-match. Один и тот же работодатель может
 *    публиковать вакансию и в Telegram-канал, и на Habr. Если их обе
 *    учесть как разные — медиана сместится, особенно у редких ролей с
 *    маленькой выборкой.
 *
 * Стратегия fuzzy:
 *   - Нормализуем employer (убираем «ООО», «ИП», кавычки, регистр).
 *   - Нормализуем title (lowercase, без лишних символов).
 *   - Нормализуем город.
 *   - Считаем «вилку в RUB» по фикс-курсу спам-фильтра.
 *   - Совпадение, если: employerNorm == employerNorm
 *       И titleNorm == titleNorm (или один — подстрока другого)
 *       И cityNorm совпадает или хотя бы один null
 *       И вилки пересекаются ≥ 80%.
 *
 * Найденные дубли НЕ удаляем тихо: возвращаем структуру с группами,
 * чтобы updateData мог посчитать «сколько было склеено». В подсчёт
 * медианы из каждой группы идёт ОДНА запись — приоритет источника
 * Telegram > Habr (Telegram чище по релевантности к нашей нише).
 *
 * См. METHODOLOGY.md → «Дедупликация».
 */

import type { RawVacancy, SourceName } from '../sources/types'
import { FX_TO_RUB, salaryPointRub } from '../filters/spam'

const SOURCE_PRIORITY: Record<SourceName, number> = {
  // Карьерные страницы компаний — первоисточник: вакансию публикует сам работодатель.
  greenhouse: 6,
  lever: 6,
  ashby: 6,
  himalayas: 4,
  hirify: 5, // основной агрегатор, данные чище и структурированнее всех — побеждает при дубле
  telegram: 3,
  hcareers: 2,
  habr: 2,
  hh: 1,
  superjob: 0,
  trudvsem: 0,
}

/** Нормализация работодателя: убираем формы собственности и кавычки. */
export function normalizeEmployer(raw: string | null): string {
  if (!raw) return ''
  let s = raw.toLowerCase().trim()
  // ООО, ОАО, ЗАО, АО, ИП, ПАО, ТОО, ЧП и т. п. — в начале или с пробелом
  s = s.replace(/\b(ооо|оао|зао|ао|пао|тоо|ип|чп|llc|inc|ltd|gmbh)\b/g, ' ')
  s = s.replace(/[«»""''`„""]/g, '')
  s = s.replace(/[^\p{L}\p{N}\s\-]/gu, ' ')
  s = s.replace(/\s+/g, ' ').trim()
  return s
}

/** Нормализация title: lowercase, без пунктуации, схлопывание пробелов. */
export function normalizeTitle(raw: string | null): string {
  if (!raw) return ''
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s\-/]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeCity(raw: string | null): string {
  if (!raw) return ''
  return raw.toLowerCase().trim()
}

/**
 * Вилка в рублях для оценки пересечения. Если у вакансии указана только
 * одна граница, считаем её и сверху, и снизу — это даёт «точку», и
 * совпадение по точке тоже сработает.
 */
function salaryRangeRub(v: RawVacancy): [number, number] | null {
  const { from, to, currency } = v.salary
  const fx = FX_TO_RUB[currency]
  if (!fx) return null
  if (from !== null && to !== null) return [from * fx, to * fx]
  if (from !== null) return [from * fx, from * fx]
  if (to !== null) return [to * fx, to * fx]
  return null
}

/** Доля пересечения двух интервалов от меньшего из них (0..1). */
function overlapRatio(a: [number, number], b: [number, number]): number {
  const lo = Math.max(a[0], b[0])
  const hi = Math.min(a[1], b[1])
  if (hi < lo) return 0
  const inter = hi - lo
  const minLen = Math.min(a[1] - a[0], b[1] - b[0])
  // Точки (len = 0): если границы совпали, считаем за полное совпадение.
  if (minLen === 0) return inter === 0 && a[0] === b[0] ? 1 : 0
  return inter / minLen
}

/** Внутри-источниковая дедупликация по (source, sourceId). */
function dedupeWithinSource(vacancies: RawVacancy[]): RawVacancy[] {
  const seen = new Set<string>()
  const out: RawVacancy[] = []
  for (const v of vacancies) {
    const key = `${v.source}::${v.sourceId}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(v)
  }
  return out
}

export interface DedupeGroup {
  /** Запись, попадающая в дальнейший расчёт (источник с высшим приоритетом). */
  keep: RawVacancy
  /** Записи-дубли, склеенные в группу. */
  duplicates: RawVacancy[]
}

export interface DedupeReport {
  /** Уникальные вакансии, которые пойдут в медиану. */
  unique: RawVacancy[]
  /** Все группы (включая одиночек). Удобно для логов и аудита. */
  groups: DedupeGroup[]
  /** Сколько слияний было сделано (≈ сколько вакансий было схлопнуто). */
  mergedCount: number
}

/**
 * Кросс-источниковая дедупликация.
 *
 * Используем O(N²) сравнение — для нашего масштаба (сотни-тысячи вакансий
 * на профессию) это копейки. Когда выборка перевалит за 50k, заменим
 * на блокирование по employerNorm.
 */
export function dedupeCrossSource(input: RawVacancy[]): DedupeReport {
  const vacancies = dedupeWithinSource(input)
  const groupOf: number[] = new Array(vacancies.length).fill(-1)
  const groups: DedupeGroup[] = []

  for (let i = 0; i < vacancies.length; i++) {
    if (groupOf[i] !== -1) continue
    const a = vacancies[i]
    const aEmp = normalizeEmployer(a.employer)
    const aTitle = normalizeTitle(a.title)
    const aCity = normalizeCity(a.location.city)
    const aRange = salaryRangeRub(a)

    const groupIdx = groups.length
    groups.push({ keep: a, duplicates: [] })
    groupOf[i] = groupIdx

    if (!aEmp || !aRange) continue // без работодателя/вилки fuzzy не строим

    for (let j = i + 1; j < vacancies.length; j++) {
      if (groupOf[j] !== -1) continue
      const b = vacancies[j]
      const bEmp = normalizeEmployer(b.employer)
      if (!bEmp || bEmp !== aEmp) continue

      const bTitle = normalizeTitle(b.title)
      const titleMatch =
        bTitle === aTitle ||
        (aTitle.length > 4 && bTitle.includes(aTitle)) ||
        (bTitle.length > 4 && aTitle.includes(bTitle))
      if (!titleMatch) continue

      const aC = aCity
      const bC = normalizeCity(b.location.city)
      const cityOk = aC === bC || !aC || !bC
      if (!cityOk) continue

      const bRange = salaryRangeRub(b)
      if (!bRange) continue
      if (overlapRatio(aRange, bRange) < 0.8) continue

      // Совпадение. Кого считать «главной» записью группы — у кого выше
      // приоритет источника. Если новый кандидат лучше — меняем keep,
      // старую keep отправляем в duplicates.
      const group = groups[groupIdx]
      if (SOURCE_PRIORITY[b.source] > SOURCE_PRIORITY[group.keep.source]) {
        group.duplicates.push(group.keep)
        group.keep = b
      } else {
        group.duplicates.push(b)
      }
      groupOf[j] = groupIdx
    }
  }

  const unique = groups.map((g) => g.keep)
  const mergedCount = groups.reduce((s, g) => s + g.duplicates.length, 0)
  return { unique, groups, mergedCount }
}

// Реэкспорт для удобства соседних модулей.
export { salaryPointRub }
