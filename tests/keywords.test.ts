import { describe, it, expect, beforeAll } from 'vitest'

let keywordMatches: (text: string, keyword: string) => boolean
beforeAll(async () => {
  process.env.SUPERJOB_SECRET_KEY ||= 'test'
  ;({ keywordMatches } = await import('../src/lib/superjob-api'))
})

describe('поиск навыков в тексте вакансии', () => {
  it('«ии» не находится внутри «компании» и «стратегии»', () => {
    expect(keywordMatches('работа в компании, контент-стратегии', 'ии')).toBe(false)
    expect(keywordMatches('опыт работы с ИИ-инструментами', 'ии')).toBe(true)
  })
  it('«ai» не находится внутри «email»', () => {
    expect(keywordMatches('пишем email-рассылки', 'ai')).toBe(false)
    expect(keywordMatches('знание AI tools', 'ai')).toBe(true)
  })
  it('«вк» не находится внутри «командировка»', () => {
    expect(keywordMatches('возможны командировки', 'вк')).toBe(false)
    expect(keywordMatches('ведение сообщества ВК', 'вк')).toBe(true)
  })
  it('длинные основы ищутся с начала слова: «англ» → «английский»', () => {
    expect(keywordMatches('английский B2', 'англ')).toBe(true)
  })
  it('SEO через дефис находится', () => {
    expect(keywordMatches('SEO-копирайтинг', 'seo')).toBe(true)
  })
})
