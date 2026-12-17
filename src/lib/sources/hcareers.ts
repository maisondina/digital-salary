/**
 * Коннектор h.careers (сервис «Эйч»).
 *
 * h.careers — Next.js App Router. Данные SSR-страницы приходят НЕ в
 * `__NEXT_DATA__` (это формат старого Pages Router), а в виде серии
 * `self.__next_f.push([1, "..."])` блоков с порезанным на куски JSON.
 * Стратегия: склеить все блоки, найти в склеенной строке объекты-вакансии
 * по присутствию поля `"salary_from"`, аккуратно вырезать каждый из них
 * и распарсить как JSON.
 *
 * Реальные поля одной вакансии (на 26 мая 2026):
 *   - title:           название вакансии
 *   - salary_from:     нижняя граница (число, может быть null)
 *   - salary_till:     верхняя граница (число, может быть null) — НЕ salary_to!
 *   - currency_sign:   "₽", "$", "€"
 *   - is_remote:       true/false
 *   - location:        строка с городом или null
 *   - city_names:      массив городов (на случай нескольких локаций)
 *   - published_at:    ISO дата
 *   - level:           массив, например ["Middle", "Senior"]
 *   - work_formats:    массив, например ["Удалённо", "Гибрид"]
 *   - experience:      строка ("5-10 лет")
 *   - slug:            UUID, он же URL-slug для /jobs/<slug>
 *   - company.name:    название компании
 *   - stacks[].name:   навыки (массив объектов) — есть прямо в листинге!
 *
 * Что НЕ берём:
 *   - estimated_salary_rub: это собственная оценка платформы (как
 *     predicted-salary у Habr), не реальная вилка от компании. Доверяем
 *     только тому, что компания указала сама в salary_from/salary_till.
 *
 * Пагинация: на странице /jobs первый экран — 20 вакансий. Дальнейшая
 * подгрузка работает через клиентский запрос к Supabase-бэкенду. На v1.0
 * ограничиваемся первой страницей; расширение — отдельная задача.
 */

import { createHash } from 'node:crypto'
import type {
  RawVacancy,
  SourceConnector,
  FetchQuery,
  Salary,
  Location,
  Currency,
} from './types'

const BASE_URL = 'https://h.careers'
const USER_AGENT =
  'digital-salary-bot/1.0 (+https://github.com/maisondina/desktop-salary; opensource salary calculator)'

async function fetchJobsListing(): Promise<string | null> {
  const url = `${BASE_URL}/jobs`
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
    if (!res.ok) {
      console.warn(`[hcareers] ${url} → ${res.status}`)
      return null
    }
    return await res.text()
  } catch (e) {
    console.warn(`[hcareers] fetch error for ${url}:`, (e as Error).message)
    return null
  }
}

/**
 * Склеить контент всех блоков self.__next_f.push([N, "<json-строка>"]).
 *
 * Next.js App Router режет stream-payload на куски ~4 КБ; целое JSON-дерево
 * получается только после конкатенации. Возвращаем единую длинную строку.
 */
function extractStreamingPayload(html: string): string {
  const re = /self\.__next_f\.push\(\[(\d+),\s*("(?:[^"\\]|\\.)*")\s*\]\)/g
  let buf = ''
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    try {
      // Второй аргумент — это JS-литерал JSON-строки. JSON.parse приведёт
      // его к обычной строке с настоящими кавычками внутри.
      const decoded = JSON.parse(m[2])
      if (typeof decoded === 'string') buf += decoded
    } catch {
      // невалидный блок пропускаем; такое бывает на самом первом сегменте
    }
  }
  return buf
}

/**
 * Найти границы объекта `{...}`, в котором лежит указанная позиция (idx),
 * с учётом строк и экранирования. Возвращает [start, end] (включительно),
 * либо null, если внешний `{` не найден.
 */
function objectBoundsAt(s: string, idx: number): [number, number] | null {
  // Идём назад до открывающей { соответствующего уровня.
  // Простой подсчёт скобок без учёта строк здесь сработает, потому что
  // мы потом проверим парсингом — невалидные кандидаты отвалятся.
  let depth = 0
  let start = -1
  for (let i = idx; i >= 0; i--) {
    const c = s[i]
    if (c === '}') depth++
    else if (c === '{') {
      if (depth === 0) {
        start = i
        break
      }
      depth--
    }
  }
  if (start < 0) return null

  // Вперёд: считаем баланс, учитывая строки и экранирование.
  let braceDepth = 0
  let inStr = false
  let escape = false
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (escape) {
      escape = false
      continue
    }
    if (c === '\\') {
      escape = true
      continue
    }
    if (c === '"') {
      inStr = !inStr
      continue
    }
    if (inStr) continue
    if (c === '{') braceDepth++
    else if (c === '}') {
      braceDepth--
      if (braceDepth === 0) return [start, i]
    }
  }
  return null
}

/**
 * Достать все вакансии из склеенной streaming-строки.
 * Маркер вакансии — поле `"salary_from"`: оно встречается ровно один раз
 * на объект вакансии и не путается с другими структурами.
 */
function extractVacancyObjects(payload: string): unknown[] {
  const out: unknown[] = []
  const marker = '"salary_from"'
  const seen = new Set<number>() // чтобы не парсить один и тот же объект дважды
  let from = 0
  while (true) {
    const i = payload.indexOf(marker, from)
    if (i < 0) break
    from = i + marker.length
    const bounds = objectBoundsAt(payload, i)
    if (!bounds) continue
    if (seen.has(bounds[0])) continue
    seen.add(bounds[0])
    const raw = payload.slice(bounds[0], bounds[1] + 1)
    try {
      out.push(JSON.parse(raw))
    } catch {
      // невалидный кандидат — пропускаем
    }
  }
  return out
}

function currencyFromSign(sign: unknown): Currency {
  if (typeof sign !== 'string') return 'RUB'
  if (sign.includes('₽')) return 'RUB'
  if (sign.includes('$')) return 'USD'
  if (sign.includes('€')) return 'EUR'
  if (/usdt/i.test(sign)) return 'USDT'
  return 'RUB'
}

function parseLocationFromObject(obj: Record<string, unknown>): Location {
  const remote = obj.is_remote === true
  const cityRaw = (obj.location as string | null) || null
  // city_names — массив, иногда есть несколько городов. Берём первый.
  const cityArr = Array.isArray(obj.city_names) ? (obj.city_names as unknown[]) : []
  const cityFromArr = cityArr.find((c) => typeof c === 'string') as string | undefined

  const cityText = (cityRaw || cityFromArr || '').toString().toLowerCase()
  let city: string | null = null
  if (/моск/.test(cityText)) city = 'Москва'
  else if (/санкт-петерб|спб|питер/.test(cityText)) city = 'Санкт-Петербург'
  else if (/новосиб/.test(cityText)) city = 'Новосибирск'
  else if (/казан/.test(cityText)) city = 'Казань'
  else if (/екатеринбург/.test(cityText)) city = 'Екатеринбург'
  else if (/нижний новгород/.test(cityText)) city = 'Нижний Новгород'
  else if (/омск/.test(cityText)) city = 'Омск'
  else if (/ростов/.test(cityText)) city = 'Ростов-на-Дону'
  else if (/краснодар/.test(cityText)) city = 'Краснодар'
  else if (/тамбов/.test(cityText)) city = 'Тамбов'
  else if (/калининград/.test(cityText)) city = 'Калининград'
  else if (/томск/.test(cityText)) city = 'Томск'

  // Worldwide / Минск / зарубеж — country=null, чтобы такие вакансии не
  // попадали в «российскую» медиану. Но саму вакансию мы пока сохраняем —
  // отсечёт фильтр по валюте/географии выше по пайплайну, если нужно.
  const isAbroad = /worldwide|за рубежом|abroad|минск|алматы|тбилиси|ереван|кипр/.test(cityText)
  return { city, country: isAbroad ? null : 'RU', remote }
}

function extractSkills(obj: Record<string, unknown>): string[] {
  const stacks = obj.stacks
  if (!Array.isArray(stacks)) return []
  const names: string[] = []
  for (const s of stacks) {
    if (s && typeof s === 'object') {
      const name = (s as Record<string, unknown>).name
      if (typeof name === 'string' && name.trim()) names.push(name.trim())
    }
  }
  return names
}

/**
 * Превратить JSON-объект из __next_f.push в RawVacancy. Возвращает null,
 * если у вакансии нет реальной зарплатной вилки (никакой `salary_from`
 * и никакой `salary_till`).
 */
function vacancyFromObject(obj: Record<string, unknown>, profession: string): RawVacancy | null {
  const title = typeof obj.title === 'string' ? obj.title.trim() : ''
  if (!title) return null

  const salaryFrom = typeof obj.salary_from === 'number' ? obj.salary_from : null
  const salaryTill = typeof obj.salary_till === 'number' ? obj.salary_till : null
  // ВАЖНО: если оба null — это «вилка скрыта», такие в расчёт не идут.
  // estimated_salary_rub НЕ используем (это оценка платформы, не реальная вилка).
  if (salaryFrom === null && salaryTill === null) return null

  const currency = currencyFromSign(obj.currency_sign)
  const salary: Salary = { from: salaryFrom, to: salaryTill, currency }

  const company = obj.company as Record<string, unknown> | undefined
  const employer = company && typeof company.name === 'string' ? company.name : null

  const location = parseLocationFromObject(obj)

  const postedAtRaw = typeof obj.published_at === 'string' ? obj.published_at : null
  let postedAt: Date | null = null
  if (postedAtRaw) {
    const d = new Date(postedAtRaw)
    if (!isNaN(d.getTime())) postedAt = d
  }

  const slug = typeof obj.slug === 'string' ? obj.slug : null
  const url = slug ? `${BASE_URL}/jobs/${slug}` : `${BASE_URL}/jobs`
  const sourceId = slug
    ? slug
    : createHash('md5').update(`${employer ?? ''}|${title}|${postedAtRaw ?? ''}`).digest('hex').slice(0, 16)

  const skills = extractSkills(obj)

  // Сборка text-поля для спам-фильтра и дедупа: заголовок + компания + навыки.
  // У h.careers «описание» в листинге не приходит (только html-ссылка
  // `description.html`, требует отдельного запроса). Это нормально для
  // расчёта медианы, но для спам-фильтра «короткие тексты» возьмём наш
  // лучший текст, который есть.
  const text = [title, employer, skills.join(', ')].filter(Boolean).join(' — ')

  return {
    source: 'hcareers',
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

// ============================================
// КЭШ ОДНОГО ПРОГОНА
// ============================================
//
// h.careers возвращает одну и ту же ленту независимо от профессии — у них
// фильтрация на клиенте. Поэтому за прогон update-data мы скачиваем
// страницу ОДИН раз и переиспользуем сырой массив для всех 8 профессий.
// Без этого было бы 8 одинаковых HTTP-запросов подряд.

let rawCache:
  | {
      fetchedAt: number
      items: Array<Omit<RawVacancy, 'profession' | 'professionRaw'>>
    }
  | null = null
const CACHE_TTL_MS = 30 * 60 * 1000 // 30 минут — дольше любого update-data

async function loadAllRawVacancies(): Promise<Array<Omit<RawVacancy, 'profession' | 'professionRaw'>>> {
  if (rawCache && Date.now() - rawCache.fetchedAt < CACHE_TTL_MS) {
    return rawCache.items
  }

  const html = await fetchJobsListing()
  if (!html) {
    rawCache = { fetchedAt: Date.now(), items: [] }
    return []
  }

  const payload = extractStreamingPayload(html)
  if (payload.length === 0) {
    console.warn('[hcareers] не нашёл блоков __next_f.push — разметка изменилась?')
    rawCache = { fetchedAt: Date.now(), items: [] }
    return []
  }

  const objects = extractVacancyObjects(payload)
  const items: Array<Omit<RawVacancy, 'profession' | 'professionRaw'>> = []
  const seenIds = new Set<string>()
  for (const obj of objects) {
    if (!obj || typeof obj !== 'object') continue
    const v = vacancyFromObject(obj as Record<string, unknown>, '__pending__')
    if (!v) continue
    if (seenIds.has(v.sourceId)) continue
    seenIds.add(v.sourceId)
    const { profession, professionRaw, ...rest } = v
    void profession
    void professionRaw
    items.push(rest)
  }

  console.log(`[hcareers] вакансий с вилкой найдено: ${items.length}`)
  rawCache = { fetchedAt: Date.now(), items }
  return items
}

export const hcareersSource: SourceConnector = {
  name: 'hcareers',
  async fetch(query: FetchQuery): Promise<RawVacancy[]> {
    const all = await loadAllRawVacancies()
    return all.map((v) => ({
      ...v,
      profession: query.profession,
      professionRaw: v.title,
    }))
  },
}

/** Только для probe-скрипта: сброс кэша между запусками. */
export function __resetHcareersCacheForProbe() {
  rawCache = null
}
