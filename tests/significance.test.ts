import { describe, it, expect } from 'vitest'
import { benjaminiHochberg, twoSidedP, FDR_Q, MIN_SKILL_EMPLOYERS } from '../src/lib/calc/regression'

// Ошибка 18.12.2026: надбавки объявлялись «подтверждёнными» по порогу t > 1,96
// при проверке 22 навыков сразу — без поправки на множественность и при 39 вакансиях от 22 компаний.
describe('поправка на множественность', () => {
  it('p по t: t=1,96 → p≈0,05', () => {
    expect(twoSidedP(1.96)).toBeCloseTo(0.05, 2)
  })
  it('один t=2,0 среди 22 навыков-пустышек не проходит FDR', () => {
    const ps = [twoSidedP(2.0), ...Array(21).fill(0.5)]
    expect(benjaminiHochberg(ps)[0]).toBeGreaterThan(FDR_Q)
  })
  it('сильный эффект проходит', () => {
    const ps = [twoSidedP(5), ...Array(21).fill(0.5)]
    expect(benjaminiHochberg(ps)[0]).toBeLessThan(FDR_Q)
  })
  it('q монотонны и не больше 1', () => {
    const q = benjaminiHochberg([0.01, 0.04, 0.03, 0.9])
    expect(Math.max(...q)).toBeLessThanOrEqual(1)
    expect(q[0]).toBeLessThanOrEqual(q[2])
  })
  it('порог работодателей не ниже 15', () => {
    expect(MIN_SKILL_EMPLOYERS).toBeGreaterThanOrEqual(15)
  })
})
