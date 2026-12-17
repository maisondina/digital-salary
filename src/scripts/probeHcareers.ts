/**
 * Проверка коннектора h.careers на живых данных.
 *
 * Без записи в JSON, без обновления сайта. Только: «вызвал коннектор —
 * вернулись ли вакансии — выглядят ли поля осмысленно — что отсеял фильтр».
 *
 * Запуск:
 *   npm run probe-hcareers
 *   npm run probe-hcareers -- "Редактор" 50
 *   npm run probe-hcareers -- "Редактор" 50 --debug      ← сохраняет сырой HTML и __NEXT_DATA__ в tmp/
 *   npm run probe-hcareers -- "Редактор" 50 --no-filter  ← показать ВСЁ, без фильтра релевантности
 */

import * as fs from 'fs'
import * as path from 'path'
import { hcareersSource, __resetHcareersCacheForProbe } from '../lib/sources/hcareers'
import { filterByRelevance } from '../lib/filters/relevance'
import { PROFESSION_KEYWORDS, RELEVANCE_MARKERS } from '../lib/sources/types'

function normalizeProfession(input: string): string {
  const lower = input.toLowerCase().trim()
  for (const canon of Object.keys(PROFESSION_KEYWORDS)) {
    if (canon.toLowerCase() === lower) return canon
  }
  return input
}

async function dumpRawAndStreamingPayload(): Promise<void> {
  const url = 'https://h.careers/jobs'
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
  const htmlPath = path.join(outDir, 'hcareers-jobs.html')
  fs.writeFileSync(htmlPath, html, 'utf-8')
  console.log(`   ✅ Полный HTML: ${htmlPath} (${(html.length / 1024).toFixed(1)} KB)`)

  // Склеиваем все блоки self.__next_f.push в одну строку и сохраняем —
  // если коннектор вдруг ничего не вернёт, по этому файлу можно глазами
  // увидеть структуру и подкрутить парсер.
  const re = /self\.__next_f\.push\(\[(\d+),\s*("(?:[^"\\]|\\.)*")\s*\]\)/g
  let payload = ''
  let m: RegExpExecArray | null
  let blocks = 0
  while ((m = re.exec(html)) !== null) {
    try {
      const decoded = JSON.parse(m[2])
      if (typeof decoded === 'string') {
        payload += decoded
        blocks++
      }
    } catch {
      // невалидный блок
    }
  }
  if (blocks === 0) {
    console.log(`   ⚠ Не нашёл ни одного блока __next_f.push — разметка h.careers изменилась.`)
    return
  }
  const payloadPath = path.join(outDir, 'hcareers-payload.txt')
  fs.writeFileSync(payloadPath, payload, 'utf-8')
  console.log(`   ✅ Склеенный streaming-payload (${blocks} блоков, ${(payload.length / 1024).toFixed(1)} KB): ${payloadPath}`)

  // Заодно посчитаем, сколько вообще объектов-вакансий в payload.
  const hits = (payload.match(/"salary_from"/g) || []).length
  console.log(`   В payload: ${hits} вхождений "salary_from" (≈ столько объектов с зарплатной вилкой)`)
}

async function main() {
  const argv = process.argv.slice(2)
  const debug = argv.includes('--debug')
  const noFilter = argv.includes('--no-filter')
  const positional = argv.filter((a) => !a.startsWith('--'))
  const rawProfession = positional[0] || 'Редактор'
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
  const limit = positional[1] ? parseInt(positional[1], 10) : 50

  if (debug) {
    await dumpRawAndStreamingPayload()
  }

  console.log(
    `\n🔍 h.careers → "${profession}" (limit=${limit}, фильтр=${noFilter ? 'OFF' : 'ON'})\n`,
  )

  // Сбрасываем модуль-уровень кэш, чтобы при повторных запусках probe
  // мы видели свежую выдачу, а не закэшированную.
  __resetHcareersCacheForProbe()

  const rawVacancies = await hcareersSource.fetch({ profession, limit })
  console.log(`\n📥 Сырых от коннектора: ${rawVacancies.length}`)

  if (rawVacancies.length === 0) {
    console.log(
      'Если ноль — структура h.careers изменилась. Запусти с --debug:\n' +
        'получишь tmp/hcareers-jobs.html и tmp/hcareers-payload.txt — пришли их мне.',
    )
    return
  }

  const { kept, dropped } = filterByRelevance(rawVacancies)
  const vacancies = noFilter ? rawVacancies : kept

  if (!noFilter) {
    console.log(`✅ Прошли фильтр: ${kept.length}`)
    console.log(`❌ Отсеяно:        ${dropped.length}\n`)
  } else {
    console.log(`⚠ Фильтр выключен — показываю все ${rawVacancies.length} вакансий\n`)
  }

  // Топ-5 для глаз
  console.log('--- Топ-5 из оставшихся ---')
  for (const v of vacancies.slice(0, 5)) {
    console.log('─'.repeat(80))
    console.log(`  ${v.title}`)
    console.log(`  Работодатель: ${v.employer ?? '—'}`)
    console.log(
      `  Зарплата: ${v.salary.from ?? '?'} – ${v.salary.to ?? '?'} ${v.salary.currency}`,
    )
    console.log(
      `  Локация: ${v.location.city ?? '—'}, ${v.location.country ?? '—'}, удалёнка=${v.location.remote ? 'да' : 'нет'}`,
    )
    console.log(`  Опубликовано: ${v.postedAt?.toISOString().slice(0, 10) ?? '—'}`)
    console.log(
      `  Навыки (${v.skills.length}): ${v.skills.slice(0, 6).join(', ')}${v.skills.length > 6 ? '…' : ''}`,
    )
    console.log(`  URL: ${v.url}`)
  }
  console.log('─'.repeat(80))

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

  // Сводка
  const withFrom = vacancies.filter((v) => v.salary.from !== null).length
  const withTo = vacancies.filter((v) => v.salary.to !== null).length
  const withEmployer = vacancies.filter((v) => v.employer).length
  const remote = vacancies.filter((v) => v.location.remote).length
  const currencies = new Map<string, number>()
  for (const v of vacancies) {
    currencies.set(v.salary.currency, (currencies.get(v.salary.currency) ?? 0) + 1)
  }

  console.log('\nСводка (после фильтра):')
  console.log(`  • Указана нижняя граница зарплаты: ${withFrom} / ${vacancies.length}`)
  console.log(`  • Указана верхняя граница:         ${withTo} / ${vacancies.length}`)
  console.log(`  • Известен работодатель:           ${withEmployer} / ${vacancies.length}`)
  console.log(`  • Удалёнка:                        ${remote} / ${vacancies.length}`)
  console.log('  • По валютам:')
  for (const [c, n] of [...currencies.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`      ${c.padEnd(8)} ${n}`)
  }
  console.log('')
}

main().catch((e) => {
  console.error('\n❌ Ошибка probe-hcareers:', e)
  process.exit(1)
})
