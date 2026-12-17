/**
 * Проверка коннектора Habr Career на живых данных.
 *
 * Без записи в JSON, без обновления сайта. Только: «вызвал коннектор —
 * вернулись ли вакансии — выглядят ли поля осмысленно — что отсеял фильтр».
 *
 * Запуск:
 *   npm run probe-habr
 *   npm run probe-habr -- SEO-специалист 50
 *   npm run probe-habr -- SEO-специалист 50 --debug      ← сохраняет сырой HTML в /tmp
 *   npm run probe-habr -- SEO-специалист 50 --no-filter  ← показать ВСЁ, без фильтра релевантности
 */

import * as fs from 'fs'
import * as path from 'path'
import { habrSource } from '../lib/sources/habr'
import { filterByRelevance } from '../lib/filters/relevance'
import { PROFESSION_KEYWORDS, RELEVANCE_MARKERS } from '../lib/sources/types'

/**
 * Нормализация названия профессии из командной строки в канонический ключ.
 *
 * Пользователь может ввести «технический писатель», «SEO-специалист»,
 * «seo», «копирайтер» в любом регистре. Мы сопоставляем с каноническим
 * ключом из PROFESSION_KEYWORDS (он же — ключ RELEVANCE_MARKERS), чтобы
 * фильтр гарантированно нашёл свои маркеры.
 *
 * Зачем: без этой нормализации probe-habr пропускал ВСЕ вакансии
 * (фильтр считал, что маркеры не настроены для строки в нижнем регистре).
 * См. историю баг-фикса 22 мая 2026.
 */
function normalizeProfession(input: string): string {
  const lower = input.toLowerCase().trim()
  for (const canon of Object.keys(PROFESSION_KEYWORDS)) {
    if (canon.toLowerCase() === lower) return canon
  }
  // Не нашли — возвращаем как есть, фильтр выдаст 'no-markers' (видимый сигнал).
  return input
}

async function dumpRawHtml(keyword: string): Promise<void> {
  const url = `https://career.habr.com/vacancies?q=${encodeURIComponent(keyword)}&type=all&page=1`
  console.log(`\n🐞 DEBUG: качаю сырой HTML с ${url}\n`)
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'digital-salary-bot/1.0 (+https://github.com/maisondina/digital-salary; opensource salary calculator)',
    },
  })
  if (!res.ok) {
    console.log(`   ⚠ HTTP ${res.status}, не сохраняю.`)
    return
  }
  const html = await res.text()
  const outDir = path.join(process.cwd(), 'tmp')
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true })
  const outPath = path.join(outDir, `habr-${keyword.replace(/\s+/g, '-')}.html`)
  fs.writeFileSync(outPath, html, 'utf-8')
  console.log(`   ✅ Полный HTML сохранён в ${outPath} (${(html.length / 1024).toFixed(1)} KB)`)

  // Выведем фрагмент первой карточки прямо в stdout — чтобы быстро понять разметку.
  const cardIdx = html.indexOf('vacancy-card')
  if (cardIdx >= 0) {
    const snippet = html.slice(cardIdx, cardIdx + 3000)
    console.log('\n--- Фрагмент первой карточки (3000 символов) ---')
    console.log(snippet)
    console.log('--- конец фрагмента ---\n')
  } else {
    console.log('   ⚠ В HTML не нашёл подстроки "vacancy-card" — разметка либо изменилась, либо это SPA-страница.')
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const debug = argv.includes('--debug')
  const noFilter = argv.includes('--no-filter')
  const positional = argv.filter((a) => !a.startsWith('--'))
  const rawProfession = positional[0] || 'Копирайтер'
  const profession = normalizeProfession(rawProfession)
  if (profession !== rawProfession) {
    console.log(`ℹ️  Профессия нормализована: "${rawProfession}" → "${profession}"`)
  }
  if (!RELEVANCE_MARKERS[profession]) {
    console.log(
      `⚠ Для профессии "${profession}" маркеры релевантности не настроены — фильтр пропустит ВСЁ.\n` +
        `   Допустимые: ${Object.keys(RELEVANCE_MARKERS).join(', ')}`,
    )
  }
  const limit = positional[1] ? parseInt(positional[1], 10) : 10

  // В debug-режиме также используем keyword из словаря — берём первый.
  if (debug) {
    const debugKeyword = profession === 'Копирайтер' ? 'копирайтер' : 'SEO'
    await dumpRawHtml(debugKeyword)
  }

  console.log(
    `\n🔍 Habr Career → "${profession}" (limit=${limit}, фильтр=${noFilter ? 'OFF' : 'ON'})\n`,
  )

  const rawVacancies = await habrSource.fetch({ profession, limit })
  console.log(`\n📥 Сырых от коннектора: ${rawVacancies.length}`)

  if (rawVacancies.length === 0) {
    console.log(
      'Если ноль — скорее всего, разметка Habr изменилась. ' +
        'Проверь регулярки в src/lib/sources/habr.ts (extractVacancyCards, parseCard).',
    )
    return
  }

  // Применяем пост-фильтр релевантности (по умолчанию).
  const { kept, dropped } = filterByRelevance(rawVacancies)
  const vacancies = noFilter ? rawVacancies : kept

  if (!noFilter) {
    console.log(`✅ Прошли фильтр: ${kept.length}`)
    console.log(`❌ Отсеяно:        ${dropped.length}\n`)
  } else {
    console.log(`⚠ Фильтр выключен — показываю все ${rawVacancies.length} вакансий\n`)
  }

  // Топ-5 показываем для глаз — что осталось.
  console.log('--- Топ-5 из оставшихся ---')
  for (const v of vacancies.slice(0, 5)) {
    console.log('─'.repeat(80))
    console.log(`  ${v.title}`)
    console.log(`  Работодатель: ${v.employer ?? '—'}`)
    console.log(
      `  Зарплата: ${v.salary.from ?? '?'} – ${v.salary.to ?? '?'} ${v.salary.currency}`,
    )
    console.log(
      `  Удалёнка: ${v.location.remote ? 'да' : 'нет'} (город — из карточки списка не получаем)`,
    )
    console.log(`  Опубликовано: ${v.postedAt?.toISOString().slice(0, 10) ?? '—'}`)
    console.log(`  Навыки (${v.skills.length}): ${v.skills.slice(0, 6).join(', ')}${v.skills.length > 6 ? '…' : ''}`)
    console.log(`  URL: ${v.url}`)
  }
  console.log('─'.repeat(80))

  // Что фильтр выкинул — критичный сигнал, чтобы видеть, не перестарался ли он.
  if (!noFilter && dropped.length > 0) {
    console.log('\n--- Отсеянные (первые 15) ---')
    const reasonCount = new Map<string, number>()
    for (const { verdict } of dropped) {
      reasonCount.set(verdict.reason, (reasonCount.get(verdict.reason) ?? 0) + 1)
    }
    for (const { vacancy, verdict } of dropped.slice(0, 15)) {
      const tag = verdict.matched ? `${verdict.reason}: «${verdict.matched}»` : verdict.reason
      console.log(`  ✗ [${tag}] ${vacancy.title}`)
    }
    console.log('\n  По причинам:')
    for (const [reason, n] of [...reasonCount.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`    ${reason.padEnd(14)} ${n}`)
    }
  }

  // Сводка по оставшимся
  const withFrom = vacancies.filter((v) => v.salary.from !== null).length
  const withTo = vacancies.filter((v) => v.salary.to !== null).length
  const withEmployer = vacancies.filter((v) => v.employer).length
  const withSkills = vacancies.filter((v) => v.skills.length > 0).length
  const remote = vacancies.filter((v) => v.location.remote).length
  const currencies = new Map<string, number>()
  for (const v of vacancies) {
    currencies.set(v.salary.currency, (currencies.get(v.salary.currency) ?? 0) + 1)
  }

  console.log('\nСводка (после фильтра):')
  console.log(`  • Указана нижняя граница зарплаты: ${withFrom} / ${vacancies.length}`)
  console.log(`  • Указана верхняя граница:         ${withTo} / ${vacancies.length}`)
  console.log(`  • Известен работодатель:           ${withEmployer} / ${vacancies.length}`)
  console.log(`  • Есть навыки:                     ${withSkills} / ${vacancies.length}`)
  console.log(`  • Удалёнка:                        ${remote} / ${vacancies.length}`)
  console.log('  • По валютам:')
  for (const [c, n] of [...currencies.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`      ${c.padEnd(8)} ${n}`)
  }
  console.log('')
}

main().catch((e) => {
  console.error('\n❌ Ошибка probe-habr:', e)
  process.exit(1)
})
