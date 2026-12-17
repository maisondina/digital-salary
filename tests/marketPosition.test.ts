import { describe, it, expect } from 'vitest'
import { positionSalary, skillStep, MarketBand, WeightedSkill, Level } from '../src/lib/calc/marketPosition'
import copywriter from '../src/data/copywriter.json'
import smm from '../src/data/smm.json'

const bandOf = (d: typeof copywriter): MarketBand => ({ start: d.regions.russia.p25_salary, top: d.regions.russia.p75_salary })
const skillsOf = (d: typeof copywriter): WeightedSkill[] => d.skills.map((s) => ({ id: s.id, frequency: s.frequency }))
const all = (d: typeof copywriter, lvl: Level) => Object.fromEntries(d.skills.map((s) => [s.id, lvl]))

describe('место в вилке рынка', () => {
  for (const [name, d] of [['копирайтер', copywriter], ['SMM', smm]] as const) {
    const band = bandOf(d as typeof copywriter)
    const sk = skillsOf(d as typeof copywriter)

    it(`${name}: без навыков — старт рынка`, () => {
      expect(positionSalary(band, sk, {})).toBe(Math.round(band.start / 100) * 100)
    })
    it(`${name}: все навыки на максимуме — ровно верх рынка, не выше`, () => {
      expect(positionSalary(band, sk, all(d as typeof copywriter, 'expert'))).toBe(Math.round(band.top / 100) * 100)
    })
    it(`${name}: каждая звезда и каждый навык только поднимают итог`, () => {
      const sel: Record<string, Level> = {}
      let prev = positionSalary(band, sk, sel)
      for (const s of sk) {
        for (const lvl of ['basic', 'confident', 'expert'] as Level[]) {
          sel[s.id] = lvl
          const cur = positionSalary(band, sk, sel)
          expect(cur).toBeGreaterThanOrEqual(prev)
          prev = cur
        }
      }
    })
    it(`${name}: прибавки на карточках сходятся с итогом (±100 ₽ на навык из-за округления)`, () => {
      const sel = all(d as typeof copywriter, 'confident')
      const sum = band.start + sk.reduce((s, k) => s + skillStep(band, sk, k.id, 'confident'), 0)
      expect(Math.abs(positionSalary(band, sk, sel) - sum)).toBeLessThanOrEqual(100 * sk.length)
    })
  }

  it('частый навык двигает сильнее редкого', () => {
    const band = bandOf(copywriter)
    const sk = skillsOf(copywriter)
    const top = [...sk].sort((a, b) => b.frequency - a.frequency)
    expect(skillStep(band, sk, top[0].id, 'expert')).toBeGreaterThan(skillStep(band, sk, top[top.length - 1].id, 'expert'))
  })

  it('пустая вилка не ломает расчёт', () => {
    expect(positionSalary({ start: 0, top: 0 }, [], {})).toBe(0)
  })
})
