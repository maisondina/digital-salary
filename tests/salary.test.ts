import { describe, it, expect } from 'vitest'
import { totalSalary, skillPriceForRegion, roundTo100 } from '../src/lib/calc/salary'
import data from '../src/data/copywriter.json'

const base = data.base_salary
const moscow = data.regions.moscow.median_salary
const allExpert = data.skills.map((s) => ({ expertImpactRub: s.levels.expert.salary_impact, level: 'expert' as const }))

describe('итоговая зарплата', () => {
  it('без навыков — медиана города, округлённая до 100 ₽', () => {
    expect(totalSalary(81250, base, [])).toBe(81300)
  })

  it('один навык — полная цена навыка', () => {
    expect(totalSalary(base, base, [{ expertImpactRub: 27500, level: 'expert' }])).toBe(roundTo100(base + 27500))
  })

  it('итог меньше простой суммы, когда навыков больше одного', () => {
    const naive = moscow + allExpert.reduce((s, x) => s + x.expertImpactRub, 0)
    expect(totalSalary(moscow, base, allExpert)).toBeLessThan(naive)
  })

  it('все навыки на максимуме не дают больше +80 % к медиане', () => {
    expect(totalSalary(moscow, base, allExpert)).toBeLessThanOrEqual(moscow * 1.8)
  })

  it('порядок выбора навыков не меняет итог', () => {
    expect(totalSalary(moscow, base, [...allExpert].reverse())).toBe(totalSalary(moscow, base, allExpert))
  })

  it('добавление навыка никогда не уменьшает итог', () => {
    let prev = totalSalary(moscow, base, [])
    for (let i = 1; i <= allExpert.length; i++) {
      const cur = totalSalary(moscow, base, allExpert.slice(0, i))
      expect(cur).toBeGreaterThanOrEqual(prev)
      prev = cur
    }
  })

  it('уровень выше — итог выше', () => {
    const s = (level: 'basic' | 'confident' | 'expert') => totalSalary(moscow, base, [{ expertImpactRub: 27500, level }])
    expect(s('basic')).toBeLessThan(s('confident'))
    expect(s('confident')).toBeLessThan(s('expert'))
  })
})

describe('цена навыка в городе', () => {
  it('в Москве дороже, чем по всей России, в той же пропорции, что и медиана', () => {
    const ru = skillPriceForRegion(27500, 'expert', base, base)
    const msk = skillPriceForRegion(27500, 'expert', base, moscow)
    expect(ru).toBe(27500)
    expect(msk).toBe(roundTo100((27500 * moscow) / base))
  })

  it('всегда кратна 100 ₽', () => {
    for (const s of data.skills) {
      for (const lvl of ['basic', 'confident', 'expert'] as const) {
        expect(skillPriceForRegion(s.levels.expert.salary_impact, lvl, base, moscow) % 100).toBe(0)
      }
    }
  })
})

describe('цены из регрессии', () => {
  it('без поправки на пересечение итог — медиана плюс сумма прибавок', () => {
    const t = totalSalary(100000, 100000, [
      { expertImpactRub: 20000, level: 'expert' },
      { expertImpactRub: 10000, level: 'expert' },
    ], { decay: 1 })
    expect(t).toBe(130000)
  })
  it('итог не выше потолка города', () => {
    expect(totalSalary(100000, 100000, allExpert, { decay: 1, cap: 150000 })).toBe(150000)
  })
})
