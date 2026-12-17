/**
 * Диагностика `.env.local`: показывает, что видит наш загрузчик.
 * Запуск:   npm run check-env
 *
 * Намеренно НЕ выводит сами значения ключей, чтобы их не утащить в логи.
 * Показывает только: где ищем файл, есть ли он, какие имена переменных
 * прочитались, и какой длины ключ.
 */

import * as fs from 'fs'
import * as path from 'path'
import { loadEnvLocal } from '../lib/env'

console.log('\n=== Диагностика .env.local ===\n')

const expectedPath = path.join(process.cwd(), '.env.local')
console.log(`Скрипт ищет файл по пути:`)
console.log(`  ${expectedPath}\n`)

if (!fs.existsSync(expectedPath)) {
  console.log('❌ Файл НЕ найден.')
  console.log('   Проверь, что он называется ровно «.env.local» (с точкой в начале),')
  console.log('   и лежит в корне проекта Digital Salary.')
  process.exit(0)
}

console.log('✅ Файл найден.')
const raw = fs.readFileSync(expectedPath, 'utf-8')
const lines = raw.split('\n')
console.log(`   Размер: ${raw.length} байт, строк: ${lines.length}\n`)

// Покажем имена переменных и есть ли у них значение (без значений!)
console.log('Имена переменных в файле (значения скрыты):')
for (const rawLine of lines) {
  const line = rawLine.trim()
  if (!line || line.startsWith('#')) continue
  const eq = line.indexOf('=')
  if (eq < 0) {
    console.log(`  ⚠ строка без «=»: «${line.slice(0, 40)}…»`)
    continue
  }
  const key = line.slice(0, eq).trim()
  const valueLen = line.slice(eq + 1).trim().length
  console.log(`  ${key} = (${valueLen} символов)`)
}

console.log('\n--- Применяем loadEnvLocal() ---')
loadEnvLocal()

const k = process.env.OPENAI_API_KEY
if (!k) {
  console.log(`\n❌ После загрузки process.env.OPENAI_API_KEY всё ещё ПУСТО.`)
  console.log(`   Скорее всего, имя ключа в файле написано не как OPENAI_API_KEY.`)
  console.log(`   Проверь точное написание: заглавные буквы, без пробелов, подчёркивания.`)
} else {
  console.log(`\n✅ OPENAI_API_KEY успешно загружен.`)
  console.log(`   Длина значения: ${k.length} символов`)
  console.log(`   Начало:         ${k.slice(0, 6)}…`)
  console.log(`   Конец:          …${k.slice(-4)}`)
  if (!k.startsWith('sk-')) {
    console.log(`   ⚠ Внимание: ключ OpenAI обычно начинается с «sk-».`)
    console.log(`     Если вместо ключа подставлено что-то другое — поправь файл.`)
  }
}

const sj = process.env.SUPERJOB_SECRET_KEY
console.log(`\nДля справки: SUPERJOB_SECRET_KEY ${sj ? `загружен (${sj.length} симв.)` : 'НЕ загружен'}`)
console.log('')
