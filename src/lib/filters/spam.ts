// Отсев сомнительных вакансий перед расчётом — по METHODOLOGY.md, раздел «Фильтрация спама и фейков».

export interface FilterableVacancy {
  id: number
  salary: number
  employer: string
  profession: string
  text: string
}

export const MLM_MARKERS = [
  'сетевой маркетинг',
  'сетевой бизнес',
  'пассивный доход',
  'инвестиции в крипт',
  'bitcoin',
  'биткоин',
  'создай свой бизнес',
  'без вложений',
  'доход от 200',
  'финансовая свобода',
]

export const MIN_DESCRIPTION_LENGTH = 100

export interface FilterReport {
  duplicates: number
  mlm: number
  shortDescription: number
  employerClones: number
  outliers: number
  kept: number
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function filterVacancies<T extends FilterableVacancy>(input: T[]): { kept: T[]; report: FilterReport } {
  const report: FilterReport = { duplicates: 0, mlm: 0, shortDescription: 0, employerClones: 0, outliers: 0, kept: 0 }

  // 1. Дубли по id внутри источника
  const seen = new Set<number>()
  let list = input.filter((v) => {
    if (seen.has(v.id)) {
      report.duplicates++
      return false
    }
    seen.add(v.id)
    return true
  })

  // 2. Пирамиды и инфобизнес
  list = list.filter((v) => {
    const t = v.text.toLowerCase()
    if (MLM_MARKERS.some((m) => t.includes(m))) {
      report.mlm++
      return false
    }
    return true
  })

  // 3. Слишком короткое описание — обычно автогенерированный мусор
  list = list.filter((v) => {
    if (v.text.trim().length < MIN_DESCRIPTION_LENGTH) {
      report.shortDescription++
      return false
    }
    return true
  })

  // 4. Один работодатель публикует больше 5 одинаковых вакансий (должность + зарплата) — считаем одной
  const keyOf = (v: T) => `${v.employer.toLowerCase().trim()}|${v.profession.toLowerCase().trim()}|${v.salary}`
  const sizes = new Map<string, number>()
  for (const v of list) sizes.set(keyOf(v), (sizes.get(keyOf(v)) ?? 0) + 1)
  const taken = new Set<string>()
  list = list.filter((v) => {
    const key = keyOf(v)
    if ((sizes.get(key) ?? 0) <= 5) return true
    if (taken.has(key)) {
      report.employerClones++
      return false
    }
    taken.add(key)
    return true
  })

  // 5. Выбросы: выше медианы на 3 стандартных отклонения или ниже 0,3 медианы
  if (list.length >= 10) {
    const salaries = list.map((v) => v.salary)
    const med = median(salaries)
    const mean = salaries.reduce((a, b) => a + b, 0) / salaries.length
    const sd = Math.sqrt(salaries.reduce((a, b) => a + (b - mean) ** 2, 0) / salaries.length)
    list = list.filter((v) => {
      if (v.salary > med + 3 * sd || v.salary < 0.3 * med) {
        report.outliers++
        return false
      }
      return true
    })
  }

  report.kept = list.length
  return { kept: list, report }
}
