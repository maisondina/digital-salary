/**
 * Коннектор Telegram — собирает посты с публичных превью каналов
 * (https://t.me/s/<channel>).
 *
 * Почему не gramjs / MTProto:
 *   t.me/s/ — это публичная веб-страница, доступная без авторизации,
 *   индексируется поисковиками. Парсить её можно без api_id/api_hash,
 *   без личного Telegram-аккаунта, без session string. Это юридически
 *   чище, проще в разработке и не задействует аккаунт Дины.
 *   См. ROADMAP → «Архитектурный поворот: t.me/s/ вместо gramjs».
 *
 * Что коннектор НЕ делает:
 *   Не превращает текст поста в `RawVacancy`. Это работа LLM-extractor'a
 *   (`src/lib/extractors/telegramExtractor.ts`, отдельный шаг): из поста
 *   нужно вытащить должность, вилку, валюту, город, навыки. Грамматики
 *   для этого нет — посты пишут люди свободным языком. Поэтому extractor
 *   работает через gpt-4o-mini structured output.
 *
 * Что коннектор делает:
 *   1. Качает превью канала (`t.me/s/<handle>`) с пагинацией в прошлое
 *      через `?before=<message_id>`.
 *   2. Вытаскивает посты: text, sourceId (channel/N), postedAt, url.
 *   3. Применяет пре-фильтр «похоже на вакансию с вилкой» — он сильно
 *      сокращает поток до LLM (рекламные посты типа «3 способа поднять
 *      доход» отсеиваются без затрат на токены).
 *
 * См. memory:
 *   - [[digital-salary-telegram-via-tme-s]] — почему отказались от gramjs.
 *   - [[digital-salary-utp-clean-numbers]] — порог 30 и спам-фильтр.
 *   - [[digital-salary-freshness-principle]] — учитываем только свежие посты.
 */

import type { TelegramChannel } from './telegram-channels'
import { TELEGRAM_CHANNELS } from './telegram-channels'

const BASE_URL = 'https://t.me/s'
const REQUEST_DELAY_MS = 800
const USER_AGENT =
  'digital-salary-bot/1.0 (+https://github.com/maisondina/digital-salary; opensource salary calculator)'

/** Сырой пост — то, что коннектор отдаёт пайплайну до LLM-extractor'a. */
export interface TelegramPost {
  /** «channel/messageId», уникально в рамках Telegram. */
  sourceId: string
  /** Имя канала (без @). */
  channel: string
  /** Целочисленный ID сообщения внутри канала. Нужен для пагинации `before`. */
  messageId: number
  /** Полный текст поста, очищенный от HTML. */
  text: string
  /** Дата публикации в источнике (ISO). null, если не получили. */
  postedAt: Date | null
  /** Прямая ссылка на пост (t.me/<channel>/<id>). */
  url: string
  /** Прошёл ли пре-фильтр «похоже на вакансию с вилкой» — см. looksLikeVacancyWithSalary. */
  looksLikeVacancy: boolean
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

function stripTags(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/**
 * Пре-фильтр «похоже на вакансию с зарплатной вилкой».
 *
 * Дешёвая проверка без LLM, отсекает большинство «мусора»:
 *   - инфоцыганские «3 способа подняться»,
 *   - рекламу курсов,
 *   - чисто новостные посты канала,
 *   - очень короткие репосты без сути.
 *
 * Условие: в тексте должно быть И слово, намекающее на оплату/зарплату,
 * И конкретное денежное число с разделителем разрядов или со словом
 * «тысяч/тыс/k/руб». Это сознательно консервативный фильтр: лучше пропустить
 * вакансию без вилки (LLM потом не извлечёт зарплату и она просто отвалится),
 * чем отправить в LLM 200 рекламных постов.
 */
export function looksLikeVacancyWithSalary(text: string): boolean {
  if (text.length < 80) return false

  const t = text.toLowerCase()

  const salaryWords = /(зарплат|зп\b|оплат|оклад|доход|гонорар|вилк|ставк|бюджет|платим|плат[яу]|за месяц|за проект|за час)/
  if (!salaryWords.test(t)) return false

  // Деньги: «50 000 ₽», «80к», «100 тыс», «$1000», «€500», «1500 usd», «120000 рублей».
  const moneyPatterns = [
    /\d{2,3}\s?\d{3}\s?(?:₽|руб|р\.|\$|€)/, // «50 000 ₽», «120 000 рублей»
    /\d{2,4}\s?(?:к|k|тыс|тысяч)\b/iu, // «80к», «100 тыс»
    /(?:\$|€|usd|eur|usdt)\s?\d{2,6}/i, // «$1000», «€500», «usd 1500»
    /\d{2,6}\s?(?:\$|€|usd|eur|usdt)\b/i, // «1500$», «3000 usd»
    /\d{4,7}\s?(?:руб|р\.|\b)/, // «80000 руб», «80000»
  ]
  return moneyPatterns.some((re) => re.test(t))
}

interface FetchOptions {
  /** Сколько страниц истории просматривать (по 20 постов на страницу). */
  maxPages?: number
  /** Не возвращать посты старше N дней. По умолчанию 30 (методология «свежесть важнее объёма»). */
  freshDays?: number
}

/**
 * Скачать одну страницу превью канала. `before` — id поста, до которого
 * листать (передаётся в `?before=<N>` Telegram'а).
 */
async function fetchPreviewPage(handle: string, before?: number): Promise<string | null> {
  const url = before
    ? `${BASE_URL}/${encodeURIComponent(handle)}?before=${before}`
    : `${BASE_URL}/${encodeURIComponent(handle)}`
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
    if (!res.ok) {
      console.warn(`[telegram] ${url} → ${res.status}`)
      return null
    }
    return await res.text()
  } catch (e) {
    console.warn(`[telegram] fetch error ${url}: ${(e as Error).message}`)
    return null
  }
}

/**
 * Найти содержимое блока `<div class="tgme_widget_message_text js-message_text" ...>...</div>`
 * с учётом вложенных `<div>`. Простая регулярка тут не работает, потому что:
 *   - в длинных постах внутри текста бывают вложенные `<div>` (цитаты, блоки),
 *   - между текстом и `_footer` Telegram вставляет превью ссылки и видео,
 *     которые сами содержат `<div>`.
 *
 * Поэтому идём по балансу: считаем открывающие и закрывающие `<div>` от точки
 * старта блока и возвращаем то, что между ними. Это устойчиво к любым
 * вложениям, что бы Telegram ни положил внутрь.
 */
function extractMessageText(html: string, startFrom: number): string | null {
  const openIdx = html.indexOf('<div class="tgme_widget_message_text js-message_text"', startFrom)
  if (openIdx < 0) return null
  // Найти конец открывающего тега `>` — отсюда начнётся текст.
  const contentStart = html.indexOf('>', openIdx)
  if (contentStart < 0) return null

  let i = contentStart + 1
  let depth = 1
  const openTagRe = /<div\b/gi
  const closeTagRe = /<\/div\s*>/gi
  while (depth > 0 && i < html.length) {
    openTagRe.lastIndex = i
    closeTagRe.lastIndex = i
    const o = openTagRe.exec(html)
    const c = closeTagRe.exec(html)
    if (!c) return null // битый HTML — не нашли закрывающий
    if (o && o.index < c.index) {
      depth++
      i = o.index + o[0].length
    } else {
      depth--
      if (depth === 0) {
        return html.slice(contentStart + 1, c.index)
      }
      i = c.index + c[0].length
    }
  }
  return null
}

/**
 * Распарсить одну страницу: вытащить массив постов.
 *
 * Стратегия:
 *   1. Идём по всем `data-post="channel/N"` — это якоря отдельных постов.
 *   2. Для каждого — ищем впереди `datetime="..."` (опубликовано когда)
 *      и текстовый блок с балансом `<div>`.
 *   3. Останавливаем поиск на границе следующего `data-post` — это защита
 *      от того, чтобы случайно вытащить дату и текст из соседнего поста.
 */
function parsePage(html: string, channel: string): TelegramPost[] {
  const posts: TelegramPost[] = []
  const anchorRe = /data-post="([^"]+)"/g
  const matches: Array<{ id: string; idx: number }> = []
  let m: RegExpExecArray | null
  while ((m = anchorRe.exec(html)) !== null) {
    matches.push({ id: m[1], idx: m.index })
  }

  for (let k = 0; k < matches.length; k++) {
    const { id: sourceId, idx } = matches[k]
    const nextIdx = k + 1 < matches.length ? matches[k + 1].idx : html.length
    const block = html.slice(idx, nextIdx)

    const [postChannel, idStr] = sourceId.split('/')
    if (postChannel !== channel) continue
    const messageId = parseInt(idStr, 10)
    if (!Number.isFinite(messageId)) continue

    // Дата
    let postedAt: Date | null = null
    const dt = /datetime="([^"]+)"/.exec(block)
    if (dt) {
      const d = new Date(dt[1])
      if (!isNaN(d.getTime())) postedAt = d
    }

    // Текст — с учётом вложенных <div>
    const rawText = extractMessageText(block, 0)
    if (!rawText) continue
    const text = stripTags(rawText)
    if (!text) continue

    posts.push({
      sourceId,
      channel,
      messageId,
      text,
      postedAt,
      url: `https://t.me/${channel}/${messageId}`,
      looksLikeVacancy: looksLikeVacancyWithSalary(text),
    })
  }
  return posts
}

/**
 * Достать посты из одного канала с пагинацией в прошлое.
 * Останавливаемся, когда пересекли порог свежести (freshDays) или дошли
 * до конца истории (Telegram перестал отдавать новые посты).
 */
export async function fetchChannelPosts(
  channel: TelegramChannel,
  opts: FetchOptions = {},
): Promise<TelegramPost[]> {
  const maxPages = opts.maxPages ?? 3
  const freshDays = opts.freshDays ?? 30
  const cutoff = new Date(Date.now() - freshDays * 86400_000)

  const collected: TelegramPost[] = []
  const seenIds = new Set<string>()
  let before: number | undefined = undefined

  for (let page = 0; page < maxPages; page++) {
    const html = await fetchPreviewPage(channel.handle, before)
    if (!html) break

    const pagePosts = parsePage(html, channel.handle)
    if (pagePosts.length === 0) break

    let oldestSeenId: number | null = null
    let pageHadFresh = false
    for (const p of pagePosts) {
      if (seenIds.has(p.sourceId)) continue
      seenIds.add(p.sourceId)
      if (oldestSeenId === null || p.messageId < oldestSeenId) oldestSeenId = p.messageId

      // Свежесть — главный принцип. Старое не собираем.
      if (p.postedAt && p.postedAt < cutoff) continue
      pageHadFresh = true
      collected.push(p)
    }

    // Если на странице не было ни одного свежего — пагинироваться дальше
    // в прошлое смысла нет, там будут только ещё более старые.
    if (!pageHadFresh) break

    // Готовим следующий запрос: листаем «до самого старого id на этой странице».
    if (oldestSeenId === null) break
    before = oldestSeenId
    if (page < maxPages - 1) await sleep(REQUEST_DELAY_MS)
  }

  return collected
}

/**
 * Скачать посты со всех «активных» каналов (core + broad).
 * Возвращает плоский массив с сохранённым каналом-источником в каждом посте.
 *
 * Не делает дедуп между каналами — это работа пайплайна выше (один и тот
 * же пост-репост может прийти из 5 каналов; LLM-extractor выдаст
 * RawVacancy с одинаковым (employer, title, salary), и дальше fuzzy-match
 * их склеит).
 */
export async function fetchAllChannels(opts: FetchOptions = {}): Promise<TelegramPost[]> {
  const result: TelegramPost[] = []
  const channels = TELEGRAM_CHANNELS.filter((c) => c.tier !== 'future')
  for (const channel of channels) {
    try {
      const posts = await fetchChannelPosts(channel, opts)
      console.log(
        `[telegram] @${channel.handle}: ${posts.length} свежих постов, ` +
          `${posts.filter((p) => p.looksLikeVacancy).length} похожих на вакансию с вилкой`,
      )
      result.push(...posts)
    } catch (e) {
      console.warn(`[telegram] @${channel.handle} → ошибка: ${(e as Error).message}`)
    }
    await sleep(REQUEST_DELAY_MS)
  }
  return result
}
