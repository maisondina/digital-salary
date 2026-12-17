/**
 * Диагностика объёма SuperJob.
 *
 * По каждой профессии делает по одному «лёгкому» запросу (page=0, count=1)
 * и логирует `total` — сколько SuperJob возвращает на этот keyword.
 *
 * Сравнивает два режима: с фильтром `no_agreement=1` (только с указанной
 * зарплатой) и без него (вообще все вакансии).
 *
 * Цель — понять «потолок» SuperJob и убедиться, что наш фильтр не съедает
 * непропорциональную долю выборки. Запуск: `npm run diagnose-superjob`.
 */

import * as fs from 'fs'
import * as path from 'path'

// tsx сам по себе .env.local не читает (в отличие от next dev/build).
// Поэтому подгружаем переменные руками — без зависимостей.
function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local')
  if (!fs.existsSync(envPath)) return
  const raw = fs.readFileSync(envPath, 'utf-8')
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    // снимаем обрамляющие кавычки, если есть
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (!(key in process.env)) {
      process.env[key] = value
    }
  }
}

loadEnvLocal()

const SUPERJOB_SECRET_KEY = process.env.SUPERJOB_SECRET_KEY

if (!SUPERJOB_SECRET_KEY) {
  throw new Error(
    'SUPERJOB_SECRET_KEY не задан. Положи ключ в .env.local или Environment Variables на Vercel.'
  )
}

const BASE_URL = 'https://api.superjob.ru/2.0'

const PROFESSIONS = [
  { name: 'Копирайтер', keyword: 'копирайтер' },
  { name: 'SMM-специалист', keyword: 'SMM менеджер' },
  { name: 'Таргетолог', keyword: 'таргетолог' },
  { name: 'SEO-специалист', keyword: 'SEO специалист' },
]

const TOWNS: { id: number | null; label: string }[] = [
  { id: null, label: 'Россия' },
  { id: 4, label: 'Москва' },
  { id: 14, label: 'СПб' },
]

interface SjResponse {
  total: number
  more: boolean
  objects: unknown[]
}

async function fetchTotal(
  keyword: string,
  townId: number | null,
  noAgreement: boolean,
): Promise<number> {
  const params = new URLSearchParams({
    keyword,
    count: '1',
    page: '0',
  })
  if (townId) params.append('town', String(townId))
  if (noAgreement) params.append('no_agreement', '1')

  const url = `${BASE_URL}/vacancies/?${params.toString()}`
  const res = await fetch(url, {
    headers: { 'X-Api-App-Id': SUPERJOB_SECRET_KEY as string },
  })

  if (!res.ok) {
    throw new Error(`SuperJob ${res.status}: ${res.statusText}`)
  }

  const data = (await res.json()) as SjResponse
  return data.total ?? 0
}

function pad(s: string, len: number): string {
  return s.length >= len ? s : s + ' '.repeat(len - s.length)
}

function padNum(n: number, len: number): string {
  const s = n.toLocaleString('ru-RU')
  return s.length >= len ? s : ' '.repeat(len - s.length) + s
}

async function main() {
  console.log('\n┌' + '─'.repeat(78) + '┐')
  console.log('│  📊 Диагностика SuperJob — сколько вакансий доступно по нашим запросам' + ' '.repeat(8) + '│')
  console.log('└' + '─'.repeat(78) + '┘')

  for (const prof of PROFESSIONS) {
    console.log(`\n🔎 ${prof.name}  (keyword: "${prof.keyword}")`)
    console.log('   ' + pad('Регион', 12) + pad('С зарплатой', 16) + pad('Все (incl. agreement)', 24) + 'Доля с з/п')

    for (const town of TOWNS) {
      try {
        const withSalary = await fetchTotal(prof.keyword, town.id, true)
        const all = await fetchTotal(prof.keyword, town.id, false)
        const share = all > 0 ? Math.round((withSalary / all) * 100) : 0
        console.log(
          '   ' +
            pad(town.label, 12) +
            padNum(withSalary, 12) + '    ' +
            padNum(all, 12) + '            ' +
            share + '%',
        )
      } catch (e) {
        console.log(`   ${town.label}: ошибка — ${(e as Error).message}`)
      }

      // Не упираемся в rate-limit
      await new Promise((r) => setTimeout(r, 400))
    }
  }

  console.log('\n💡 Подсказка:')
  console.log('   • Колонка «С зарплатой» — наш реальный потолок (мы режем agreement).')
  console.log('   • Колонка «Все» — общий объём SuperJob по этому keyword.')
  console.log('   • Если «Все» сильно больше «С зарплатой» — стоит подумать, как доставать вилки из текста.')

  // ============================================
  // КОНТРОЛЬНАЯ ГРУППА — жив ли вообще SuperJob?
  // ============================================
  console.log('\n')
  console.log('┌' + '─'.repeat(78) + '┐')
  console.log('│  🩺 Контрольная группа — проверяем, что SuperJob в принципе живой' + ' '.repeat(13) + '│')
  console.log('└' + '─'.repeat(78) + '┘')

  const CONTROL = [
    { name: 'Программист', keyword: 'программист' },
    { name: 'Менеджер по продажам', keyword: 'менеджер по продажам' },
    { name: 'Бухгалтер', keyword: 'бухгалтер' },
    { name: 'Водитель', keyword: 'водитель' },
  ]

  for (const item of CONTROL) {
    try {
      const all = await fetchTotal(item.keyword, null, false)
      console.log(`   ${pad(item.name + ` ("${item.keyword}")`, 40)} → ${padNum(all, 8)} вакансий по России`)
    } catch (e) {
      console.log(`   ${item.name}: ошибка — ${(e as Error).message}`)
    }
    await new Promise((r) => setTimeout(r, 400))
  }

  // ============================================
  // АЛЬТЕРНАТИВНЫЕ KEYWORD ДЛЯ НАШЕЙ НИШИ
  // ============================================
  console.log('\n')
  console.log('┌' + '─'.repeat(78) + '┐')
  console.log('│  🔁 Альтернативные keyword — может, мы просто запрашиваем не теми словами' + ' '.repeat(4) + '│')
  console.log('└' + '─'.repeat(78) + '┘')

  const ALTERNATIVES = [
    'редактор',
    'автор',
    'контент-менеджер',
    'контент-маркетолог',
    'маркетолог',
    'интернет-маркетолог',
    'специалист по рекламе',
    'SMM',
    'SEO',
    'PR-менеджер',
    'технический писатель',
    'UX-редактор',
  ]

  for (const kw of ALTERNATIVES) {
    try {
      const all = await fetchTotal(kw, null, false)
      console.log(`   ${pad(`"${kw}"`, 30)} → ${padNum(all, 8)} вакансий по России`)
    } catch (e) {
      console.log(`   "${kw}": ошибка — ${(e as Error).message}`)
    }
    await new Promise((r) => setTimeout(r, 400))
  }

  console.log('')
}

main().catch((e) => {
  console.error('\n❌ Ошибка диагностики:', e)
  process.exit(1)
})
