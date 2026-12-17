/**
 * Коннектор Habr Career — парсит публичные страницы /vacancies.
 *
 * Habr Career не предоставляет официального API, но публичные страницы
 * открыты для индексации (`meta-robots: index, follow`) и доступны без
 * авторизации. Мы их читаем, аккуратно соблюдая паузы между запросами.
 *
 * ВАЖНО: разметка Habr может меняться. Селекторы ниже — на момент мая 2026.
 * Если что-то перестало парситься — запусти `npm run probe-habr`, посмотри
 * вывод и поправь регулярки.
 *
 * Стратегия:
 *   1. Идём по страницам списка `career.habr.com/vacancies?q=<keyword>&type=all&page=N`.
 *   2. Для каждой страницы выдёргиваем карточки.
 *   3. Из карточки берём: title, employer, salary, location, url, postedAt.
 *   4. Доп.запрос к карточке за описанием (для навыков) — TODO,
 *      делаем позже, если базовая выборка пройдёт.
 */

import type {
  RawVacancy,
  SourceConnector,
  FetchQuery,
  Salary,
  Location,
} from './types'
import { PROFESSION_KEYWORDS } from './types'

const BASE_URL = 'https://career.habr.com'
const REQUEST_DELAY_MS = 800
const MAX_PAGES = 20 // ~500 вакансий на keyword — больше Habr обычно не отдаёт
const USER_AGENT =
  'digital-salary-bot/1.0 (+https://github.com/maisondina/digital-salary; opensource salary calculator)'

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

async function fetchPage(keyword: string, page: number): Promise<string | null> {
  const url = `${BASE_URL}/vacancies?q=${encodeURIComponent(keyword)}&type=all&page=${page}`
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
    if (!res.ok) {
      console.warn(`[habr] ${url} → ${res.status}`)
      return null
    }
    return await res.text()
  } catch (e) {
    console.warn(`[habr] fetch error for ${url}:`, (e as Error).message)
    return null
  }
}

/**
 * Вытащить все карточки вакансий со страницы списка.
 * Habr использует разметку:
 *   <div class="vacancy-card-list-item ..."><div class="vacancy-card">...
 * Поэтому делим по строке `<div class="vacancy-card"` ровно (без хвостов).
 */
function extractVacancyCards(html: string): string[] {
  const marker = '<div class="vacancy-card">'
  const parts = html.split(marker)
  // [0] — header до первой карточки; остальное — карточки.
  // Каждой возвращаемой строке приклеиваем marker обратно для удобства парсинга.
  return parts.slice(1).map((s) => marker + s)
}

function stripTags(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function firstMatch(html: string, re: RegExp): string | null {
  const m = re.exec(html)
  return m ? m[1] : null
}

/**
 * Извлекает {from, to, currency} из строки вроде:
 *   "от 100 000 ₽", "от 1000 до 1500 $", "100 000 – 200 000 ₽", "$2 000".
 * Логика: сначала смотрим, есть ли «до» — это вилка с верхней границей;
 * потом по «от» и числам понимаем, что именно указано.
 */
function parseSalary(raw: string | null): Salary {
  const empty: Salary = { from: null, to: null, currency: 'RUB' }
  if (!raw) return empty
  const text = raw.replace(/\s+/g, ' ').trim()

  // Валюта — определяем явно
  let currency: Salary['currency'] = 'RUB'
  if (/\$/.test(text)) currency = 'USD'
  else if (/€/.test(text)) currency = 'EUR'
  else if (/USDT|tether/i.test(text)) currency = 'USDT'

  // Числа в строке: "100 000", "1500"
  const numbers = (text.match(/\d[\d\s]*\d|\d+/g) || [])
    .map((s) => parseInt(s.replace(/\s/g, ''), 10))
    .filter((n) => !isNaN(n) && n >= 100) // отсекаем мелочёвку

  if (numbers.length === 0) return { ...empty, currency }

  const hasFrom = /\bот\b/i.test(text)
  const hasTo = /\bдо\b/i.test(text) || /[—–-]/.test(text)

  // «от X до Y» или «X — Y» — полная вилка
  if (hasTo && numbers.length >= 2) {
    return { from: numbers[0], to: numbers[1], currency }
  }
  // «до X» — только верхняя
  if (hasTo && !hasFrom && numbers.length === 1) {
    return { from: null, to: numbers[0], currency }
  }
  // «от X» — только нижняя
  if (hasFrom) {
    return { from: numbers[0], to: null, currency }
  }
  // Два числа без явных «от/до» — считаем вилкой
  if (numbers.length >= 2) {
    return { from: numbers[0], to: numbers[1], currency }
  }
  // Одно число — считаем «от»
  return { from: numbers[0], to: null, currency }
}

function parseLocation(raw: string | null): Location {
  const empty: Location = { city: null, country: 'RU', remote: false }
  if (!raw) return empty
  const text = stripTags(raw).toLowerCase()
  const remote = /удал[её]нн|remote|удал[её]нка/i.test(text)
  // Самые частые
  let city: string | null = null
  if (/москв/i.test(text)) city = 'Москва'
  else if (/санкт-петерб|спб|питер/i.test(text)) city = 'Санкт-Петербург'
  else if (/новосиб/i.test(text)) city = 'Новосибирск'
  else if (/казан/i.test(text)) city = 'Казань'
  else if (/екатеринбург/i.test(text)) city = 'Екатеринбург'
  return { city, country: 'RU', remote }
}

function parsePostedAt(raw: string | null): Date | null {
  if (!raw) return null
  const text = stripTags(raw).toLowerCase()
  const now = new Date()
  if (/сегодня|только что|секунд|минут/.test(text)) return now
  const daysAgo = /(\d+)\s*д[ен]/.exec(text)
  if (daysAgo) {
    const d = new Date(now)
    d.setDate(d.getDate() - parseInt(daysAgo[1], 10))
    return d
  }
  const hoursAgo = /(\d+)\s*час/.exec(text)
  if (hoursAgo) {
    const d = new Date(now)
    d.setHours(d.getHours() - parseInt(hoursAgo[1], 10))
    return d
  }
  // Если в карточке стоит абсолютная дата ISO — попробуем.
  const iso = /(\d{4}-\d{2}-\d{2})/.exec(text)
  if (iso) {
    const d = new Date(iso[1])
    if (!isNaN(d.getTime())) return d
  }
  return null
}

function parseCard(cardHtml: string, profession: string): RawVacancy | null {
  // Заголовок + URL вакансии.
  // Разметка: <a class="vacancy-card__title-link" href="/vacancies/X">Название</a>
  const titleHref = firstMatch(
    cardHtml,
    /<a[^>]*class="[^"]*vacancy-card__title-link[^"]*"[^>]*href="([^"]+)"[^>]*>/,
  )
  const titleText = firstMatch(
    cardHtml,
    /<a[^>]*class="[^"]*vacancy-card__title-link[^"]*"[^>]*>([\s\S]*?)<\/a>/,
  )
  if (!titleHref || !titleText) return null

  const title = stripTags(titleText)
  const url = titleHref.startsWith('http') ? titleHref : `${BASE_URL}${titleHref}`
  const sourceId = titleHref.replace(/^\/vacancies\//, '').replace(/\/$/, '')

  // ЗАРПЛАТА — ключевой момент.
  // Habr различает basic-salary (реальная вилка от компании) и
  // predicted-salary (их собственная эвристика). Берём ТОЛЬКО реальные.
  // Если в карточке только predicted — отбрасываем вакансию.
  // Если в карточке вообще нет basic-salary — значит, компания зарплату
  // не указала, а есть только predicted-salary (или ничего). Отбрасываем.
  const basicSalaryText = firstMatch(
    cardHtml,
    /class="[^"]*basic-salary[^"]*"[^>]*>([^<]+)</,
  )
  if (!basicSalaryText) return null
  const salary = parseSalary(basicSalaryText)
  if (salary.from === null && salary.to === null) return null

  // РАБОТОДАТЕЛЬ
  // <div class="vacancy-card__company"><a class="link-comp..." href="/companies/X">Name</a></div>
  const employerRaw = firstMatch(
    cardHtml,
    /<div[^>]*class="[^"]*vacancy-card__company[^"]*"[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/,
  )
  const employer = employerRaw ? stripTags(employerRaw) : null

  // НАВЫКИ — из секции vacancy-card__skills
  // Берём всё, что после маркера, ловим basic-chip__text. До маркера
  // могут быть чипы грейда («Senior») и формата работы («Можно удалённо»),
  // их учитываем отдельно.
  const skills: string[] = []
  const skillsIdx = cardHtml.indexOf('vacancy-card__skills')
  if (skillsIdx >= 0) {
    const skillsHtml = cardHtml.slice(skillsIdx)
    const re = /<div[^>]*class="[^"]*basic-chip__text[^"]*"[^>]*>([^<]+)<\/div>/g
    let m: RegExpExecArray | null
    while ((m = re.exec(skillsHtml)) !== null) {
      const skill = m[1].trim()
      if (skill && !skills.includes(skill)) skills.push(skill)
    }
  }

  // УДАЛЁНКА — чип "Можно удалённо" в meta-блоке (до vacancy-card__skills).
  const remote = /Можно\s+удал[её]нн/i.test(cardHtml)

  // ЛОКАЦИЯ — на странице списка Habr не указывает город. Останется null;
  // если в будущем понадобится — берём из детальной карточки /vacancies/<id>.
  const location: Location = { city: null, country: 'RU', remote }

  // Дата
  let postedAt: Date | null = null
  const dateRaw = firstMatch(cardHtml, /<time[^>]*datetime="([^"]+)"[^>]*>/)
  if (dateRaw) {
    const d = new Date(dateRaw)
    if (!isNaN(d.getTime())) postedAt = d
  }
  if (!postedAt) {
    const rel = firstMatch(cardHtml, /<time[^>]*>([\s\S]*?)<\/time>/)
    postedAt = parsePostedAt(rel)
  }

  const text = stripTags(cardHtml)

  return {
    source: 'habr',
    sourceId,
    profession,
    professionRaw: title,
    title,
    employer,
    salary,
    location,
    skills,
    text,
    url,
    postedAt,
    fetchedAt: new Date(),
  }
}

export const habrSource: SourceConnector = {
  name: 'habr',
  async fetch(query: FetchQuery): Promise<RawVacancy[]> {
    const keywords =
      PROFESSION_KEYWORDS[query.profession]?.habr ?? [query.profession]
    // Если для этой профессии Habr неприменим (`habr: []`), просто
    // ничего не делаем — это намеренное отключение, см. PROFESSION_KEYWORDS.
    if (keywords.length === 0) {
      console.log(`[habr] профессия "${query.profession}" не покрывается Habr, пропускаем.`)
      return []
    }
    const results: RawVacancy[] = []
    const seenIds = new Set<string>()

    for (const keyword of keywords) {
      console.log(`[habr] ищем "${keyword}"...`)
      for (let page = 1; page <= MAX_PAGES; page++) {
        const html = await fetchPage(keyword, page)
        if (!html) break

        const cards = extractVacancyCards(html)
        if (cards.length === 0) {
          console.log(`[habr] стр.${page} — карточек не найдено, останавливаемся.`)
          break
        }

        let added = 0
        for (const card of cards) {
          const vacancy = parseCard(card, query.profession)
          if (!vacancy) continue
          if (seenIds.has(vacancy.sourceId)) continue
          seenIds.add(vacancy.sourceId)
          results.push(vacancy)
          added++
          if (query.limit && results.length >= query.limit) {
            console.log(`[habr] достигнут limit=${query.limit}`)
            return results
          }
        }
        console.log(`[habr] стр.${page}: +${added} (всего ${results.length})`)

        // Habr ограничивает выдачу — обычно не более 20 страниц.
        if (added === 0) break
        await sleep(REQUEST_DELAY_MS)
      }
    }

    return results
  },
}
