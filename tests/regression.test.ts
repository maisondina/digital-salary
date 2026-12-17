import { describe, it, expect } from 'vitest'
import { skillPremiums, percentile, RegressionRow } from '../src/lib/calc/regression'

// Синтетический рынок с известными ценами: «А» даёт +20 %, «Б» +10 %, «В» ничего не даёт,
// но «В» почти всегда просят вместе с «А». Простая разница медиан припишет «В» чужую прибавку.
function market(n = 2000, seed = 1): RegressionRow[] {
  let s = seed
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const rows: RegressionRow[] = []
  for (let i = 0; i < n; i++) {
    const a = rnd() < 0.4
    const b = rnd() < 0.3
    const c = a ? rnd() < 0.8 : rnd() < 0.1
    const town = rnd() < 0.3 ? 4 : rnd() < 0.2 ? 14 : 1
    const noise = Math.exp((rnd() - 0.5) * 0.3)
    const salary = 80000 * (town === 4 ? 1.25 : town === 14 ? 1.1 : 1) * (a ? 1.2 : 1) * (b ? 1.1 : 1) * noise
    rows.push({ salary, townId: town, skills: [a && 'А', b && 'Б', c && 'В'].filter(Boolean) as string[] })
  }
  return rows
}

describe('цены навыков при прочих равных', () => {
  const res = skillPremiums(market(), ['А', 'Б', 'В'])
  const get = (n: string) => res.find((r) => r.name === n)!.premium

  it('находит настоящие прибавки с точностью ±3 п. п.', () => {
    expect(get('А')).toBeGreaterThan(0.17)
    expect(get('А')).toBeLessThan(0.23)
    expect(get('Б')).toBeGreaterThan(0.07)
    expect(get('Б')).toBeLessThan(0.13)
  })

  it('не приписывает навыку прибавку соседа', () => {
    expect(Math.abs(get('В'))).toBeLessThan(0.03)
  })

  it('город не путается с навыком', () => {
    const moscowOnly = market().map((r) => ({ ...r, skills: r.townId === 4 ? [...r.skills, 'Г'] : r.skills }))
    const g = skillPremiums(moscowOnly, ['А', 'Б', 'В', 'Г']).find((r) => r.name === 'Г')!
    expect(Math.abs(g.premium)).toBeLessThan(0.05)
  })
})

describe('перцентиль', () => {
  it('90-й перцентиль из 1…10 — около 9', () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9)
  })
})
