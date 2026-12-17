/**
 * Ежедневный сбор сырья в копилку (Supabase).
 *
 * Что делает (дёшево, БЕЗ ИИ — просто скачать и сохранить):
 *   1. Тянет из Hirify ВСЮ нишу целиком (marketing + content_creation),
 *      по обоим рынкам отдельно (СНГ и международный), включая вакансии без
 *      зарплаты — они нужны для анализа навыков.
 *   2. Складывает всё в таблицу `vacancies` (upsert). Дубли невозможны:
 *      UNIQUE(source, source_id) на стороне БД. Уже известные вакансии не
 *      плодятся, а обновляют last_seen_at.
 *
 * Профессию здесь НЕ определяем — это делает расчётный слой позже, читая из
 * копилки. Наша задача — не потерять данные (Hirify стирает их через ~месяц).
 *
 * Запуск:
 *   npm run collect                 # оба рынка, все страницы
 *   npm run collect -- --cis        # только СНГ
 *   npm run collect -- --intl       # только международный
 *
 * Ставится на ежедневный автозапуск (cron) после первой ручной проверки.
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal()

import { hirifySource } from '../lib/sources/hirify'
import { isStoreConfigured, upsertVacancies, countVacancies } from '../lib/db/vacancyStore'
import type { Market } from '../lib/sources/types'

const MAX_PAGES = 300 // с запасом; коннектор сам остановится на последней странице

function pagesArg(): number {
  const i = process.argv.indexOf('--pages')
  if (i >= 0 && process.argv[i + 1]) {
    const n = parseInt(process.argv[i + 1], 10)
    if (Number.isFinite(n) && n > 0) return n
  }
  return MAX_PAGES
}

async function collectMarket(market: Market): Promise<number> {
  const maxPages = pagesArg()
  console.log(`\n📥 Сбор: рынок ${market === 'cis' ? 'СНГ' : 'международный'} … (до ${maxPages} стр.)`)
  const raw = await hirifySource.fetch({
    profession: '(вся ниша)', // профессию определим позже; для сбора неважно
    market,
    includeNoSalary: true,
    noSkillFilter: true,
    maxPages,
  })
  const withSalary = raw.filter((v) => typeof v.salaryUsd === 'number').length
  console.log(`   получено: ${raw.length} (с зарплатой: ${withSalary})`)
  const sent = await upsertVacancies(raw)
  console.log(`   записано в копилку (upsert): ${sent}`)
  return raw.length
}

async function main() {
  const args = process.argv.slice(2)
  const onlyCis = args.includes('--cis')
  const onlyIntl = args.includes('--intl')
  const markets: Market[] = onlyCis ? ['cis'] : onlyIntl ? ['international'] : ['cis', 'international']

  console.log('\n╔══════════════════════════════════════════════════╗')
  console.log('║   DIGITAL SALARY — сбор в копилку (Supabase)      ║')
  console.log('╚══════════════════════════════════════════════════╝')

  if (!isStoreConfigured()) {
    console.error('\n❌ Копилка недоступна: задай SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY в .env.local (см. npm run check-db).')
    process.exit(1)
  }
  if (!process.env.HIRIFY_API_KEY) {
    console.error('\n❌ Нет HIRIFY_API_KEY в .env.local — нечем тянуть вакансии.')
    process.exit(1)
  }

  const before = await countVacancies()
  console.log(`\nВ копилке сейчас: ${before} вакансий.`)

  const start = Date.now()
  let fetched = 0
  for (const m of markets) {
    try {
      fetched += await collectMarket(m)
    } catch (e) {
      console.error(`   ❌ ошибка на рынке ${m}:`, (e as Error).message)
    }
  }

  const after = await countVacancies()
  const elapsed = Math.round((Date.now() - start) / 1000)
  console.log('\n──────────────────────────────────────────────────')
  console.log(`Скачано за прогон: ${fetched}`)
  console.log(`В копилке было: ${before} → стало: ${after} (новых: ${after - before})`)
  console.log(`Время: ${elapsed} сек.`)
  console.log('Дубли и повторы не плодятся — у уже известных обновился last_seen_at.\n')
}

main().catch((e) => {
  console.error('\n❌ КРИТИЧЕСКАЯ ОШИБКА сбора:', e)
  process.exit(1)
})
