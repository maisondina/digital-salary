/**
 * Загрузчик `.env.local` для скриптов, запускаемых через tsx.
 *
 * Почему он нужен: Next.js (через `next dev`/`next build`) сам подгружает
 * переменные из `.env.local` в `process.env`. А когда мы запускаем
 * наши служебные скрипты — `tsx src/scripts/foo.ts` — Next.js здесь нет,
 * и переменные не подхватываются. Из-за этого, например, `OPENAI_API_KEY`
 * лежит в файле, но скрипт его не видит и падает.
 *
 * Поэтому каждый скрипт в `src/scripts/*.ts` импортирует `loadEnvLocal()`
 * первой строкой — и переменные становятся доступны до того, как другие
 * модули прочитают `process.env`.
 *
 * Не используем пакет `dotenv` нарочно: не хотим лишнюю зависимость ради
 * 30 строк парсинга. Если когда-то понадобятся редкие фичи (multiline,
 * variable expansion) — заменим на `dotenv`, интерфейс остаётся тот же.
 */

import * as fs from 'fs'
import * as path from 'path'

let loaded = false

/**
 * Прочитать `.env.local` из корня проекта и заполнить `process.env`.
 * Существующие переменные не перезаписываются — это даёт возможность
 * переопределять значения прямо в терминале: `OPENAI_API_KEY=sk-... npm run ...`.
 *
 * Идемпотентна: можно звать сколько угодно раз, прочитает один.
 */
export function loadEnvLocal(): void {
  if (loaded) return
  loaded = true

  const filePath = path.join(process.cwd(), '.env.local')
  if (!fs.existsSync(filePath)) {
    // Тихо — это норма для prod-окружения, где env берётся из Vercel.
    return
  }

  const content = fs.readFileSync(filePath, 'utf-8')
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim()
    // Пропускаем комментарии и пустые строки
    if (!line || line.startsWith('#')) continue

    const eq = line.indexOf('=')
    if (eq < 0) continue

    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()

    // Убираем парные кавычки по краям, если есть
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    if (!key) continue
    // Существующие переменные не трогаем
    if (process.env[key] !== undefined) continue
    process.env[key] = value
  }
}
