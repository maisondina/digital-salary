import { describe, it, expect } from 'vitest'
import { annualUsd, detectPeriod, monthlyRub, rangeWeight, salaryUsdFor, midpoint } from '../src/lib/calc/salaryPoint'
import { USD_RUB, RUB_PER } from '../src/lib/fx'

// Ошибка 18.12.2026: в декабре у международных вакансий Hirify в salary_in_usd лежала
// месячная сумма от годовой вилки (60 000–70 000 USD → 5 417). Тесты ниже ловят её возврат.
describe('годовая зарплата международной вакансии', () => {
  it('годовая вилка в USD остаётся годовой', () => {
    expect(annualUsd({ from: 60_000, to: 70_000, currency: 'USD' })).toBe(65_000)
  })
  it('годовая вилка в GBP не превращается в месячную', () => {
    const y = annualUsd({ from: 38_561, to: 45_267, currency: 'GBP' })!
    expect(y).toBeGreaterThan(45_000)
    expect(y).toBeLessThan(65_000)
  })
  it('месячная 5 000 USD → 60 000 в год', () => {
    expect(annualUsd({ from: 5_000, to: 5_000, currency: 'USD' })).toBe(60_000)
  })
  it('дневная 400 GBP с явным периодом → около 100–150k USD в год', () => {
    const y = annualUsd({ from: 400, to: 400, currency: 'GBP' }, 'day')!
    expect(detectPeriod(400 * RUB_PER.GBP / USD_RUB)).toBe('day')
    expect(y).toBeGreaterThan(100_000)
    expect(y).toBeLessThan(150_000)
  })
  // Ошибка 18.12.2026: 800–1 200 $ (часто месячная) угадывалась как ставка в день → 260–360k $ в год.
  it('зона «в день» без явного периода не считается', () => {
    expect(annualUsd({ from: 1_000, to: 1_000, currency: 'USD' })).toBeNull()
  })
  it('почасовая 26 USD → 54 080 в год (2080 часов)', () => {
    expect(annualUsd({ from: 26, to: 26, currency: 'USD' })).toBe(54_080)
  })
  it('спорная зона 15–30k не считается', () => {
    expect(annualUsd({ from: 20_000, to: 22_000, currency: 'USD' })).toBeNull()
  })
  it('неизвестная валюта не считается', () => {
    expect(annualUsd({ from: 100_000, to: 120_000, currency: 'XYZ' })).toBeNull()
  })
  // Ошибка 18.12.2026: 600 $ в месяц на Филиппинах принимались за ставку в день.
  it('явный период источника важнее угадывания', () => {
    expect(annualUsd({ from: 600, to: 600, currency: 'USD' }, 'month')).toBe(7_200)
  })
  it('для валют стран с низкими зарплатами период не угадываем', () => {
    expect(annualUsd({ from: 1_200_000, to: 1_200_000, currency: 'INR' })).toBeNull()
  })
  it('без вилки период не определить', () => {
    expect(salaryUsdFor('international', { from: null, to: null, currency: 'USD' }, 5417)).toBeNull()
  })
})

// Ошибка 18.12.2026: рубли переводились в доллары по курсу Hirify (~75), а обратно по 95 —
// рублёвые медианы на сайте завышались примерно на четверть.
describe('рубли без двойной конвертации', () => {
  it('рублёвая вилка возвращается теми же рублями', () => {
    const usd = salaryUsdFor('cis', { from: 80_000, to: 120_000, currency: 'RUB' }, 1333)!
    expect(Math.round(usd * USD_RUB)).toBe(100_000)
  })
  it('monthlyRub — середина рублёвой вилки', () => {
    expect(monthlyRub({ from: 80_000, to: 120_000, currency: 'RUB' })).toBe(100_000)
  })
  it('одна граница — как есть, без домножения', () => {
    expect(midpoint({ from: 90_000, to: null, currency: 'RUB' })).toBe(90_000)
  })
})

// Решение Дины 18.12.2026: широкие вилки не выкидывать (у крупных компаний они законны) — меньший вес.
describe('вес широкой вилки', () => {
  it('узкая вилка — полный вес', () => {
    expect(rangeWeight({ from: 100, to: 140, currency: 'USD' })).toBe(1)
  })
  it('широкая вилка остаётся в выборке с меньшим весом', () => {
    const w = rangeWeight({ from: 50_000, to: 150_000, currency: 'USD' })
    expect(w).toBeGreaterThan(0.4)
    expect(w).toBeLessThan(1)
  })
})
