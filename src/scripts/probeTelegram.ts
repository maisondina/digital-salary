/**
 * Проверка Telegram-коннектора на живых данных.
 *
 * Что делает:
 *   - Скачивает превью одного или всех каналов (`t.me/s/<channel>`).
 *   - Показывает: сколько постов всего, сколько свежих (≤ 30 дней),
 *     сколько похожих на вакансию с вилкой по пре-фильтру.
 *   - Выводит первые 3 поста дословно — чтобы видеть, что коннектор
 *     действительно вытащил живой текст.
 *
 * Без LLM-extractor'a: тут не извлекаются ни должность, ни вилка.
 * Цель скрипта — понять, на сколько LLM-вызовов мы потенциально заходим,
 * и убедиться, что HTTP-парсер не сломан.
 *
 * Запуск:
 *   npm run probe-telegram                        # все каналы, по 1 странице
 *   npm run probe-telegram -- work_copywriters    # один канал
 *   npm run probe-telegram -- work_copywriters 3  # один канал, 3 страницы (~60 постов в прошлое)
 *   npm run probe-telegram -- --all 1             # все каналы, по 1 странице
 *   npm run probe-telegram -- --fresh 7           # ограничить свежесть 7 днями
 */

import {
  fetchChannelPosts,
  fetchAllChannels,
  type TelegramPost,
} from '../lib/sources/telegram'
import { TELEGRAM_CHANNELS } from '../lib/sources/telegram-channels'

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : def
}

async function main() {
  const argv = process.argv.slice(2)
  const positional = argv.filter((a) => !a.startsWith('--'))
  const all = argv.includes('--all') || positional.length === 0
  const freshDays = parseInt(arg('--fresh') ?? '30', 10)
  const channelHandle = positional[0]
  const maxPages = positional[1] ? parseInt(positional[1], 10) : 1

  console.log(
    `\n🔍 Telegram preview → ${all ? 'все каналы' : `@${channelHandle}`} ` +
      `(страниц=${maxPages}, свежесть=${freshDays} дн.)\n`,
  )

  let posts: TelegramPost[]
  if (all) {
    posts = await fetchAllChannels({ maxPages, freshDays })
  } else {
    const ch = TELEGRAM_CHANNELS.find((c) => c.handle === channelHandle)
    if (!ch) {
      console.error(
        `\n❌ Канал @${channelHandle} не найден в TELEGRAM_CHANNELS. ` +
          `Список см. в src/lib/sources/telegram-channels.ts.\n`,
      )
      process.exit(1)
    }
    posts = await fetchChannelPosts(ch, { maxPages, freshDays })
  }

  const total = posts.length
  const withVacancy = posts.filter((p) => p.looksLikeVacancy).length
  const withDate = posts.filter((p) => p.postedAt).length

  console.log(`\n📊 Сводка:`)
  console.log(`  Всего свежих постов:                  ${total}`)
  console.log(`  С датой публикации:                   ${withDate} / ${total}`)
  console.log(`  Прошли пре-фильтр «вакансия с вилкой»: ${withVacancy} / ${total}`)

  if (all) {
    // Разбивка по каналам — что тащит, что молчит.
    const byChannel = new Map<string, { total: number; vac: number }>()
    for (const p of posts) {
      const cur = byChannel.get(p.channel) ?? { total: 0, vac: 0 }
      cur.total++
      if (p.looksLikeVacancy) cur.vac++
      byChannel.set(p.channel, cur)
    }
    console.log(`\n📡 По каналам (всего постов / похожих на вакансию):`)
    const rows = [...byChannel.entries()].sort((a, b) => b[1].vac - a[1].vac)
    for (const [ch, v] of rows) {
      console.log(`  @${ch.padEnd(25)} ${v.total.toString().padStart(3)}  / ${v.vac.toString().padStart(3)}`)
    }
    const silent = TELEGRAM_CHANNELS.filter(
      (c) => c.tier !== 'future' && !byChannel.has(c.handle),
    )
    if (silent.length > 0) {
      console.log(`\n🔇 Каналы без свежих постов за окно: ${silent.length}`)
      for (const c of silent) console.log(`  @${c.handle} — ${c.note}`)
    }
  }

  console.log(`\n📝 Первые 3 поста с пометкой «похоже на вакансию»:`)
  const samples = posts.filter((p) => p.looksLikeVacancy).slice(0, 3)
  for (const p of samples) {
    console.log('─'.repeat(80))
    console.log(`  ${p.url}`)
    console.log(`  Опубликовано: ${p.postedAt?.toISOString().slice(0, 10) ?? '—'}`)
    console.log(`  Длина: ${p.text.length} символов`)
    console.log(`  ${p.text.slice(0, 400)}${p.text.length > 400 ? '…' : ''}`)
  }
  console.log('─'.repeat(80))
  console.log('')
}

main().catch((e) => {
  console.error('\n❌ Ошибка probe-telegram:', e)
  process.exit(1)
})
