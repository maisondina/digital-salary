/**
 * Проверка LLM-extractor'a на живых Telegram-постах.
 *
 * Запуск:
 *   npm run probe-extractor                              # 3 поста из work_copywriters
 *   npm run probe-extractor -- marketing_jobs 5          # 5 постов из конкретного канала
 *   npm run probe-extractor -- work_copywriters 5 --dry  # ничего не отправлять в OpenAI,
 *                                                          только показать, что пошло бы
 *
 * Что выводит:
 *   - сколько постов взято с канала,
 *   - сколько прошли пре-фильтр «похоже на вакансию»,
 *   - что вернул LLM по каждому,
 *   - сколько в итоге дошло до RawVacancy.
 *
 * Зачем флаг --dry: чтобы можно было «потрогать» промпт и убедиться, что
 * в LLM пойдёт ровно тот текст, который мы видим, БЕЗ траты токенов.
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal() // должен быть до любого кода, читающего process.env

import { fetchChannelPosts, type TelegramPost } from '../lib/sources/telegram'
import { TELEGRAM_CHANNELS } from '../lib/sources/telegram-channels'
import {
  extractFromPost,
  toRawVacancy,
  type ExtractedVacancy,
} from '../lib/extractors/telegramExtractor'
import { flushCache, cacheSize } from '../lib/extractors/cache'

async function main() {
  const argv = process.argv.slice(2)
  const dry = argv.includes('--dry')
  const positional = argv.filter((a) => !a.startsWith('--'))
  const handle = positional[0] || 'work_copywriters'
  const limit = positional[1] ? parseInt(positional[1], 10) : 3

  const channel = TELEGRAM_CHANNELS.find((c) => c.handle === handle)
  if (!channel) {
    console.error(`Канал @${handle} не найден в TELEGRAM_CHANNELS.`)
    process.exit(1)
  }

  console.log(
    `\n🔍 LLM-extractor → @${handle} (limit=${limit}, режим=${dry ? 'DRY (без API)' : 'LIVE'})\n`,
  )

  const posts = await fetchChannelPosts(channel, { maxPages: 2, freshDays: 30 })
  const candidates = posts.filter((p) => p.looksLikeVacancy).slice(0, limit)
  console.log(`📥 Свежих постов: ${posts.length}`)
  console.log(`📥 Прошли пре-фильтр: ${posts.filter((p) => p.looksLikeVacancy).length}`)
  console.log(`📤 На извлечение возьмём первые: ${candidates.length}\n`)

  if (candidates.length === 0) {
    console.log('Кандидатов нет — выходим.')
    return
  }

  let kept = 0
  let dropped = 0
  for (const post of candidates) {
    console.log('─'.repeat(80))
    console.log(`  📍 ${post.url}`)
    console.log(`  Опубликовано: ${post.postedAt?.toISOString().slice(0, 10) ?? '—'}`)
    console.log(`  Длина: ${post.text.length} симв.`)

    if (dry) {
      console.log(`  🔸 DRY: текст, который ушёл бы в LLM (первые 400 симв.):`)
      console.log(`     ${post.text.slice(0, 400)}${post.text.length > 400 ? '…' : ''}`)
      continue
    }

    let extracted: ExtractedVacancy
    try {
      extracted = await extractFromPost(post)
    } catch (e) {
      console.log(`  ❌ Ошибка извлечения: ${(e as Error).message}`)
      continue
    }

    console.log(`  is_vacancy:        ${extracted.is_vacancy}`)
    console.log(`  is_monthly_salary: ${extracted.is_monthly_salary}`)
    console.log(`  title:             ${extracted.title ?? '—'}`)
    console.log(`  profession:        ${extracted.profession ?? '—'}`)
    console.log(`  employer:          ${extracted.employer ?? '—'}`)
    console.log(
      `  salary:            ${extracted.salary.from ?? '?'}–${extracted.salary.to ?? '?'} ${extracted.salary.currency}`,
    )
    console.log(
      `  location:          ${extracted.location.city ?? '—'}, ${extracted.location.country}, remote=${extracted.location.remote}`,
    )
    console.log(`  skills (${extracted.skills.length}): ${extracted.skills.slice(0, 6).join(', ')}${extracted.skills.length > 6 ? '…' : ''}`)

    const raw = toRawVacancy(post, extracted)
    if (raw) {
      kept++
      console.log(`  ✅ Идёт в калькулятор: ${raw.profession}`)
    } else {
      dropped++
      const reason =
        !extracted.is_vacancy ? 'не вакансия' :
        !extracted.is_monthly_salary ? 'не месячная зарплата' :
        extracted.salary.from === null && extracted.salary.to === null ? 'без вилки' :
        !extracted.profession ? 'не наша профессия' :
        'неизвестная причина'
      console.log(`  ⏸  В калькулятор НЕ идёт: ${reason}`)
    }
  }
  console.log('─'.repeat(80))

  if (!dry) {
    flushCache()
    console.log(`\n📊 Итог: ${kept} в калькулятор, ${dropped} отсеяно. Кэш: ${cacheSize()} записей.\n`)
  }
}

main().catch((e) => {
  console.error('\n❌ Ошибка probe-extractor:', e)
  process.exit(1)
})
