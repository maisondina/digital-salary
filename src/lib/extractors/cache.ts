/**
 * Простой файловый кэш для LLM-вызовов.
 *
 * Зачем: каждый LLM-вызов — это запрос с задержкой и (немного) денег.
 * Если мы один раз обработали вакансию `hirify/12345`, повторно дёргать
 * модель не надо — данные неизменны, результат тот же. Кэш по `sourceId`
 * (`channel/messageId`, `hirify/<id>` и т. п.) закрывает эту тему.
 *
 * Реализация: один JSON-файл на каждый именованный кэш в `cache/`. Простая
 * карта `key → value`. Сознательно примитивно — нам не нужны TTL, мульти-юзер.
 *
 * Фабрика `createCache(fileName, version)` создаёт независимый кэш со своим
 * файлом и версией. У каждого потребителя (telegram-extractor, hirify-
 * классификатор) — свой кэш и своя версия, чтобы изменение промпта одного
 * не инвалидировало кэш другого.
 *
 * Старые экспорты (`getCached`/`setCached`/`flushCache`/…) сохранены как
 * инстанс telegram-extractor'а — чтобы не трогать существующий код.
 *
 * Если когда-нибудь перейдём на Supabase — кэш переедет в таблицу с тем же
 * ключом; интерфейс останется тот же.
 */

import * as fs from 'fs'
import * as path from 'path'

const CACHE_DIR = path.join(process.cwd(), 'cache')

type CacheRecord = unknown // конкретный тип задаёт вызывающая сторона

interface CacheShape {
  /** Версия схемы/промпта. При изменении — старые записи игнорируются. */
  version: number
  records: Record<string, CacheRecord>
}

export interface Cache {
  getCached<T = CacheRecord>(key: string): T | undefined
  setCached(key: string, value: CacheRecord): void
  flushCache(): void
  clearCache(): void
  cacheSize(): number
}

/**
 * Создать независимый именованный кэш.
 * @param fileName имя файла в cache/ (например, 'hirify-classifier.json')
 * @param version  версия; поднимать при изменении промпта/схемы потребителя
 */
export function createCache(fileName: string, version: number): Cache {
  const filePath = path.join(CACHE_DIR, fileName)
  let memoryCache: CacheShape | null = null

  function ensureLoaded(): CacheShape {
    if (memoryCache) return memoryCache
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true })
    if (fs.existsSync(filePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as CacheShape
        if (raw.version === version && raw.records) {
          memoryCache = raw
          return memoryCache
        }
        console.warn(
          `[cache:${fileName}] версия в файле (${raw.version}) ≠ текущей (${version}) — игнорирую старые записи.`,
        )
      } catch (e) {
        console.warn(`[cache:${fileName}] не смог распарсить: ${(e as Error).message} — стартую с пустого.`)
      }
    }
    memoryCache = { version, records: {} }
    return memoryCache
  }

  return {
    getCached<T = CacheRecord>(key: string): T | undefined {
      return ensureLoaded().records[key] as T | undefined
    },
    setCached(key: string, value: CacheRecord): void {
      ensureLoaded().records[key] = value
    },
    flushCache(): void {
      if (!memoryCache) return
      fs.writeFileSync(filePath, JSON.stringify(memoryCache, null, 2), 'utf-8')
    },
    clearCache(): void {
      memoryCache = null
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
    },
    cacheSize(): number {
      return Object.keys(ensureLoaded().records).length
    },
  }
}

// ── Кэш telegram-extractor'а (обратная совместимость) ─────────────────────
// Подняли 1→2: enum профессий 4→8 (20 мая). 2→3: уточнение is_monthly_salary
// (21 мая). 3→4: перенос PROFESSIONS.md в SYSTEM_PROMPT (22 мая).
// Поднимать при любом изменении схемы/промпта telegram-extractor'а.
const TELEGRAM_CACHE_VERSION = 4

const telegramCache = createCache('telegram-extractor.json', TELEGRAM_CACHE_VERSION)

export const getCached = telegramCache.getCached
export const setCached = telegramCache.setCached
export const flushCache = telegramCache.flushCache
export const clearCache = telegramCache.clearCache
export const cacheSize = telegramCache.cacheSize
