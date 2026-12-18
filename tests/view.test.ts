import { describe, it, expect } from 'vitest'
import { estimate, type ProfessionView } from '../src/lib/view'

const p: ProfessionView = {
  name: 'Тест', p25: 60_000, median: 80_000, p75: 120_000, sample: 100, remoteShare: 0.5, updatedAt: '', source: '', windowDays: 180,
  skills: [
    { id: 'a', name: 'A', frequency: 0.5, premium: { pct: 0.2, low: 0.1, high: 0.3, vacancies: 50, employers: 30 } },
    { id: 'b', name: 'B', frequency: 0.4, premium: { pct: 0.1, low: 0.05, high: 0.15, vacancies: 40, employers: 20 } },
    { id: 'c', name: 'C', frequency: 0.9, premium: null },
  ],
}

describe('оценка по навыкам', () => {
  it('без навыков — медиана', () => {
    expect(estimate(p, new Set(), 100).value).toBe(80_000)
  })
  it('неподтверждённый навык не двигает цифру', () => {
    expect(estimate(p, new Set(['c']), 100).value).toBe(80_000)
  })
  // Ошибка 17.12.2026: надбавки складывались в рублях и раздували итог.
  it('надбавки перемножаются, а не складываются', () => {
    const e = estimate(p, new Set(['a', 'b']), 100)
    expect(e.value).toBe(Math.round((80_000 * 1.2 * 1.1) / 100) * 100)
    expect(e.low).toBeLessThan(e.value)
    expect(e.high).toBeGreaterThan(e.value)
    expect(e.used.map((s) => s.id)).toEqual(['a', 'b'])
  })
})
