import { describe, expect, it } from 'vitest'
import data from '../src/data/screen.json'
import { columns, fits, median, nextSkills, paysLess, scaleFor, type ScreenData } from '../src/lib/screen'
import { compareScreens, validateScreen } from '../src/lib/screenCheck'
import { SKILL_EN, TEXT } from '../src/lib/screenText'
import { catalogNames } from '../src/lib/skills/catalog'
import { skillsFromEnglishText } from '../src/lib/skills/fromEnglishText'

const screen = data as unknown as ScreenData
const all = Object.values(screen.markets).flatMap((m) => Object.values(m))

describe('арифметика экрана', () => {
  it('медиана и доля вакансий, где платят меньше', () => {
    expect(median([30, 10, 20])).toBe(20)
    expect(median([10, 20])).toBe(15)
    expect(median([])).toBe(0)
    expect(paysLess([10, 20, 20, 30], 20)).toBe(1)
  })
  it('вакансия подходит, только если закрыты все её навыки', () => {
    const needs = [[0], [0, 1], [], [0, -1]]
    expect(fits(needs, new Set())).toBe(1)
    expect(fits(needs, new Set([0]))).toBe(2)
    expect(fits(needs, new Set([0, 1]))).toBe(3)
  })
  it('подсказка навыка: прирост совпадает с пересчётом', () => {
    expect(nextSkills([[0], [0, 1], [1], [1]], new Set([0]), 2)).toEqual([{ index: 1, gain: 3 }])
  })
  it('на шкалу попадают все зарплаты до одной', () => {
    for (const p of all.filter((x) => x.pay.length)) {
      const { max, ticks } = scaleFor(p.pay)
      expect(columns(p.pay, max, 40).flat()).toHaveLength(p.pay.length)
      expect(ticks.at(-1)).toBe(max)
      expect(max).toBeGreaterThan(median(p.pay))
    }
  })
})

describe('данные и тексты', () => {
  it('опубликованный файл проходит проверку', () => expect(validateScreen(screen)).toEqual([]))
  // Без перевода еженедельное обновление остановилось бы, как только навык попадёт в список.
  it('у каждого навыка словаря есть английское имя', () => {
    expect([...catalogNames()].filter((n) => /[а-яё]/i.test(n) && !SKILL_EN[n])).toEqual([])
  })
  it('сбой сбора не пропускаем на сайт', () => {
    const broken: ScreenData = structuredClone(screen)
    broken.markets.ru.smm.pay = broken.markets.ru.smm.pay.slice(0, 50)
    expect(compareScreens(screen, broken).length).toBeGreaterThan(0)
    expect(compareScreens(screen, screen)).toEqual([])
  })
  // Дина, 21.12.2026: между цифрой и процентом пробела нет.
  it('процент пишется слитно', () => {
    expect(TEXT.ru.above('55%')).toContain('55%')
    expect(JSON.stringify([TEXT.ru.above('55%'), TEXT.en.above('55%')])).not.toMatch(/\d[\s\u00A0]%/)
  })
  it('просто «AI» в описании компании — не навык', () => {
    expect(skillsFromEnglishText('We are an AI company')).toEqual([])
    expect(skillsFromEnglishText('Experience with AI tools and SEO')).toEqual(['Работа с ИИ', 'SEO'])
  })
})
