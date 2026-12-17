import { describe, it, expect } from 'vitest'
import { filterVacancies, FilterableVacancy } from '../src/lib/filters/spam'

const long = 'Пишем тексты для сайта и рассылок, работаем с редактором и дизайнером, нужен опыт от года и портфолио. '.repeat(2)
const v = (id: number, salary: number, extra: Partial<FilterableVacancy> = {}): FilterableVacancy => ({
  id, salary, employer: `Компания ${id}`, profession: 'Копирайтер', text: long, ...extra,
})
const base = Array.from({ length: 40 }, (_, i) => v(i + 1, 70000 + i * 1000))

describe('фильтр вакансий', () => {
  it('убирает дубли по id', () => {
    expect(filterVacancies([...base, v(1, 70000)]).report.duplicates).toBe(1)
  })
  it('убирает пирамиды', () => {
    const r = filterVacancies([...base, v(100, 90000, { text: long + ' Пассивный доход без вложений!' })])
    expect(r.report.mlm).toBe(1)
  })
  it('убирает слишком короткие описания', () => {
    expect(filterVacancies([...base, v(101, 80000, { text: 'Копирайтер' })]).report.shortDescription).toBe(1)
  })
  it('больше 5 одинаковых вакансий работодателя считает одной, 5 и меньше не трогает', () => {
    const clones = Array.from({ length: 7 }, (_, i) => v(200 + i, 85000, { employer: 'ООО Ромашка' }))
    const few = Array.from({ length: 3 }, (_, i) => v(300 + i, 86000, { employer: 'ООО Лютик' }))
    const r = filterVacancies([...base, ...clones, ...few])
    expect(r.report.employerClones).toBe(6)
  })
  it('убирает «600 тысяч для копирайтера» и «зарплату за еду»', () => {
    const r = filterVacancies([...base, v(400, 600000), v(401, 15000)])
    expect(r.report.outliers).toBe(2)
    expect(r.kept.find((x) => x.id === 400)).toBeUndefined()
  })
})
