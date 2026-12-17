/**
 * Диагностика Telegram-каналов как источника вакансий.
 *
 * Ходит по списку каналов через публичное web-зеркало t.me/s/<channel>,
 * с пагинацией ?before=<message_id> уходит вглубь истории.
 *
 * Считает:
 *   • сколько постов собрано (с учётом пагинации)
 *   • за какой период (от-до)
 *   • среднюю плотность постов в день
 *   • грубую долю постов, в которых *похоже на вилку зарплаты* (наличие
 *     паттернов "30-50 тыс", "70 000 ₽", "₽", "руб", "k" рядом с числами)
 *
 * Цель — увидеть фактический объём вакансий до того, как закладывать
 * MTProto-клиент, LLM-экстрактор и Anthropic-ключ. Если каналы суммарно
 * выдают сотни постов в неделю с вилками — Telegram реально primary source.
 *
 * Запуск:
 *   npm run diagnose-telegram                          — 1 страница (~20 постов) с каждого канала
 *   npm run diagnose-telegram -- --depth=5             — 5 страниц (~100 постов) с каждого
 *   npm run diagnose-telegram -- --depth=10 --days=90  — листать до 10 страниц или до 90 дней назад
 *   npm run diagnose-telegram -- freelansta edit_zp    — только эти каналы (1 страница)
 */

// Список каналов из папки Дины (без @). Источник: SOURCES.md.
// При расширении — добавлять сюда И в SOURCES.md.
const DEFAULT_CHANNELS = [
  // первая партия (10 шт)
  'freelansta',
  'work_copywriters',
  'edit_zp',
  'zdemcv',
  'huggabletalents',
  'workasap',
  'normrabota',
  'tj_collega',
  'copywriter_vacancies',
  'self_ma',
  // вторая партия (22 шт)
  'textodromo',
  'dddwork',
  'dnative_job100',
  'hiredge',
  'marketing_jobs',
  'heyanie',
  'forallmarketing',
  'productjobgo',
  'digital_hr',
  'edujobs',
  'jobforpr',
  'geekjobs',
  'forallmedia',
  'Work4writers',
  'cliquejobs',
  'budujobs',
  'normremote',
  'post_wintour_jobs',
  'rcm_job',
  'digital_jobster',
  'rabota_go',
  'rabota_freelancee',
]

interface ChannelStats {
  channel: string
  status: 'ok' | 'private_or_404' | 'error'
  postCount: number
  oldestDate: Date | null
  newestDate: Date | null
  daysSinceLastPost: number | null
  isActive: boolean // последний пост свежее staleCutoffDays — канал живой
  daysSpan: number
  postsPerDay: number
  postsWithSalaryHint: number
  shareWithSalaryHint: number
  errorMessage?: string
}

async function fetchChannelPage(channel: string, before?: number): Promise<string | null> {
  const url = before
    ? `https://t.me/s/${channel}?before=${before}`
    : `https://t.me/s/${channel}`
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    },
  })

  if (!res.ok) return null
  return res.text()
}

function extractPostIds(html: string): number[] {
  // data-post="channel/12345"
  const ids: number[] = []
  const re = /data-post="[^"]+\/(\d+)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const id = parseInt(m[1], 10)
    if (!isNaN(id)) ids.push(id)
  }
  return ids
}

function extractPostDates(html: string): Date[] {
  // <time class="time" datetime="2026-05-13T08:42:00+00:00">
  const dates: Date[] = []
  const re = /<time[^>]*datetime="([^"]+)"[^>]*>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const d = new Date(m[1])
    if (!isNaN(d.getTime())) dates.push(d)
  }
  return dates
}

function countPosts(html: string): number {
  // Каждое сообщение оборачивается в <div class="tgme_widget_message_wrap ...">
  const matches = html.match(/tgme_widget_message_wrap/g)
  return matches ? matches.length : 0
}

function extractPostTexts(html: string): string[] {
  // Текст внутри <div class="tgme_widget_message_text" ...>...</div>
  // Регулярка нежадная, флаг s для match-newline.
  const re =
    /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/g
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    // Снимаем теги, декодируем базовые HTML-сущности.
    const text = m[1]
      .replace(/<br\s*\/?>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
    out.push(text)
  }
  return out
}

// Грубая эвристика: «похоже на вилку или фикс зарплаты в посте».
// Точность нам не нужна, нам нужен порядок цифр.
function looksLikeSalary(text: string): boolean {
  const lower = text.toLowerCase()
  // Прямые знаки рубля и обозначения
  if (/[\d\s.]{2,}\s?[₽]/.test(text)) return true
  if (/[\d\s.]{2,}\s?(руб\b|р\b|₽)/i.test(text)) return true
  // "30-50 тыс", "70 000 руб", "тариф 50 000", "ставка 60к"
  if (/\d{1,3}[\s.]?\d{3}/.test(text) && /(тыс|руб|зарплат|вилк|тариф|ставк|оклад|з\/?п|зп)/i.test(lower))
    return true
  if (/\d+\s?(тыс|тысяч)/i.test(text)) return true
  if (/\d+\s?[-–—]\s?\d+\s?(тыс|тысяч|к\b|k\b|₽|руб)/i.test(text)) return true
  if (/\$\s?\d/.test(text)) return true // зарубежные ставки $
  return false
}

async function analyzeChannel(
  channel: string,
  opts: { maxDepth: number; maxDays: number; staleCutoffDays: number },
): Promise<ChannelStats> {
  const empty: ChannelStats = {
    channel,
    status: 'private_or_404',
    postCount: 0,
    oldestDate: null,
    newestDate: null,
    daysSinceLastPost: null,
    isActive: false,
    daysSpan: 0,
    postsPerDay: 0,
    postsWithSalaryHint: 0,
    shareWithSalaryHint: 0,
  }

  // Уникальные посты по id, чтобы не считать пересечения между страницами.
  const seenIds = new Set<number>()
  const allDates: Date[] = []
  const allTexts: string[] = []
  let beforeId: number | undefined = undefined
  const cutoffDate = new Date(Date.now() - opts.maxDays * 24 * 60 * 60 * 1000)

  for (let page = 0; page < opts.maxDepth; page++) {
    let html: string | null
    try {
      html = await fetchChannelPage(channel, beforeId)
    } catch (e) {
      if (allTexts.length === 0) {
        return { ...empty, status: 'error', errorMessage: (e as Error).message }
      }
      break
    }
    if (!html) {
      if (allTexts.length === 0) return empty
      break
    }

    const ids = extractPostIds(html)
    const dates = extractPostDates(html)
    const texts = extractPostTexts(html)

    // Сопоставляем тексты/даты с id по порядку появления в HTML.
    // (Все три массива идут в одном порядке, по DOM-структуре t.me/s/.)
    const pageLen = Math.min(ids.length, dates.length, texts.length)
    let newPostsThisPage = 0
    for (let i = 0; i < pageLen; i++) {
      if (seenIds.has(ids[i])) continue
      if (dates[i] < cutoffDate) continue
      seenIds.add(ids[i])
      allDates.push(dates[i])
      allTexts.push(texts[i])
      newPostsThisPage++
    }

    // Останавливаемся: страница пустая, новых постов нет, или ушли за cutoff.
    if (pageLen === 0) break
    if (newPostsThisPage === 0) break
    const oldestOnPage = dates.slice().sort((a, b) => a.getTime() - b.getTime())[0]
    if (oldestOnPage && oldestOnPage < cutoffDate) break

    // Следующая страница — до самого старого id с текущей.
    const minId = Math.min(...ids)
    if (!isFinite(minId)) break
    beforeId = minId

    // Маленькая пауза, чтобы не злить t.me
    await new Promise((r) => setTimeout(r, 300))
  }

  if (allTexts.length === 0) return empty

  const sorted = allDates.slice().sort((a, b) => a.getTime() - b.getTime())
  const oldest = sorted[0]
  const newest = sorted[sorted.length - 1]
  const daysSpan = Math.max(
    1,
    Math.round((newest.getTime() - oldest.getTime()) / (1000 * 60 * 60 * 24)),
  )
  const daysSinceLastPost = Math.floor(
    (Date.now() - newest.getTime()) / (1000 * 60 * 60 * 24),
  )
  const isActive = daysSinceLastPost <= opts.staleCutoffDays

  const withSalary = allTexts.filter(looksLikeSalary).length
  const share = allTexts.length > 0 ? withSalary / allTexts.length : 0

  return {
    channel,
    status: 'ok',
    postCount: allTexts.length,
    oldestDate: oldest,
    newestDate: newest,
    daysSinceLastPost,
    isActive,
    daysSpan,
    postsPerDay: allTexts.length / daysSpan,
    postsWithSalaryHint: withSalary,
    shareWithSalaryHint: share,
  }
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length)
}

function formatDate(d: Date | null): string {
  if (!d) return '—'
  return d.toISOString().slice(0, 10)
}

function parseArgs(argv: string[]): {
  channels: string[]
  maxDepth: number
  maxDays: number
  staleCutoffDays: number
} {
  // Дефолты ориентированы на «свежие данные» — последние 30 дней по живым каналам.
  let maxDepth = 5
  let maxDays = 30
  let staleCutoffDays = 14
  const channels: string[] = []
  for (const a of argv) {
    if (a.startsWith('--depth=')) maxDepth = Math.max(1, parseInt(a.slice(8), 10) || 1)
    else if (a.startsWith('--days=')) maxDays = Math.max(1, parseInt(a.slice(7), 10) || 30)
    else if (a.startsWith('--stale=')) staleCutoffDays = Math.max(1, parseInt(a.slice(8), 10) || 14)
    else if (!a.startsWith('--')) channels.push(a.replace(/^@/, ''))
  }
  return {
    channels: channels.length > 0 ? channels : DEFAULT_CHANNELS,
    maxDepth,
    maxDays,
    staleCutoffDays,
  }
}

async function main() {
  const { channels, maxDepth, maxDays, staleCutoffDays } = parseArgs(process.argv.slice(2))

  console.log('\n┌' + '─'.repeat(78) + '┐')
  console.log(
    '│  📡 Диагностика Telegram-каналов — публичные данные через t.me/s/' + ' '.repeat(13) + '│',
  )
  console.log('└' + '─'.repeat(78) + '┘')
  console.log(
    `\nКаналов: ${channels.length}.  Глубина: до ${maxDepth} стр. (~${maxDepth * 20} постов).  Окно: последние ${maxDays} дн.  «Мёртв» если без постов > ${staleCutoffDays} дн.\n`,
  )

  console.log(
    '  ' +
      pad('Канал', 24) +
      pad('Статус', 14) +
      pad('Постов', 8) +
      pad('Посл. пост', 13) +
      pad('Постов/день', 13) +
      'Доля с вилкой',
  )
  console.log('  ' + '─'.repeat(95))

  let activePosts = 0
  let activePostsPerDay = 0
  let activeCount = 0
  let inactiveCount = 0
  let closedCount = 0
  let withSalaryTotal = 0
  let withSalaryDenom = 0

  for (const ch of channels) {
    const stats = await analyzeChannel(ch, { maxDepth, maxDays, staleCutoffDays })

    let status: string
    if (stats.status === 'error') status = '⚠ ошибка'
    else if (stats.status === 'private_or_404') status = '× закрыт/404'
    else if (!stats.isActive) status = '⚪ неактивен'
    else status = '✓ активен'

    const sharePct = (stats.shareWithSalaryHint * 100).toFixed(0) + '%'
    const lastPost =
      stats.daysSinceLastPost === null
        ? '—'
        : stats.daysSinceLastPost === 0
        ? 'сегодня'
        : `${stats.daysSinceLastPost} дн. назад`

    console.log(
      '  ' +
        pad(ch, 24) +
        pad(status, 14) +
        pad(stats.postCount === 0 ? '—' : String(stats.postCount), 8) +
        pad(lastPost, 13) +
        pad(stats.status === 'ok' ? stats.postsPerDay.toFixed(1) : '—', 13) +
        (stats.status === 'ok' ? `${sharePct} (${stats.postsWithSalaryHint}/${stats.postCount})` : '—'),
    )

    if (stats.status === 'ok' && stats.isActive) {
      activeCount++
      activePosts += stats.postCount
      activePostsPerDay += stats.postsPerDay
      withSalaryTotal += stats.postsWithSalaryHint
      withSalaryDenom += stats.postCount
    } else if (stats.status === 'ok' && !stats.isActive) {
      inactiveCount++
    } else {
      closedCount++
    }

    await new Promise((r) => setTimeout(r, 300))
  }

  console.log('  ' + '─'.repeat(95))
  console.log(`\nИТОГО (только живые каналы — на них и опираемся):`)
  console.log(
    `  • Активных:  ${activeCount}   Неактивных (>${staleCutoffDays} дн. без постов): ${inactiveCount}   Закрытых/ошибок: ${closedCount}`,
  )
  console.log(`  • Постов в выборке:       ${activePosts}`)
  console.log(`  • Суммарно постов в день: ~${activePostsPerDay.toFixed(1)}`)
  const withSalaryShare = withSalaryDenom > 0 ? withSalaryTotal / withSalaryDenom : 0
  console.log(
    `  • Постов с вилкой:        ${withSalaryTotal} из ${withSalaryDenom} (${Math.round(
      withSalaryShare * 100,
    )}%)`,
  )
  const salaryPostsPerDay = activePostsPerDay * withSalaryShare
  console.log(`  • С вилкой в день:        ~${salaryPostsPerDay.toFixed(1)} (до дедупа)`)
  console.log(
    `    После дедупа (×0.4–0.5, оценка): ~${(salaryPostsPerDay * 0.4).toFixed(1)}–${(salaryPostsPerDay * 0.5).toFixed(1)} уник. вакансий/день`,
  )

  console.log('\n💡 Подсказка:')
  console.log('   • «Активные» — каналы, у которых последний пост был ≤ N дней назад (по умолчанию 14).')
  console.log('   • В итог включаем ТОЛЬКО активные — мёртвые и пустые каналы не дают актуальных данных.')
  console.log('   • Доля с вилкой — regex-эвристика (~70% точность). LLM-extractor даст точнее.')
  console.log('   • Дедуп — пока оценка: ~50–60% постов дублируются между каналами (1 пост HR → 3–5 каналов).')
  console.log('   • Закрытые каналы — только через MTProto-клиент (gramjs).\n')
}

main().catch((e) => {
  console.error('\n❌ Ошибка диагностики Telegram:', e)
  process.exit(1)
})
