/**
 * Проверка связи с копилкой (Supabase). Запуск: npm run check-db
 *
 * Что делает: проверяет ключи, считает строки, и делает безопасный
 * круговой тест — кладёт одну тестовую запись, читает счётчик, удаляет её.
 * Никаких настоящих данных не трогает. Если всё зелёное — копилка готова.
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal()

import { isStoreConfigured, upsertVacancies, countVacancies } from '../lib/db/vacancyStore'
import type { RawVacancy } from '../lib/sources/types'

async function deleteSelftest(): Promise<void> {
  const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '')
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  await fetch(`${url}/rest/v1/vacancies?source=eq.selftest`, {
    method: 'DELETE',
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  })
}

async function main() {
  console.log('\n=== Проверка копилки (Supabase) ===\n')
  if (!isStoreConfigured()) {
    console.log('❌ Не заданы SUPABASE_URL и/или SUPABASE_SERVICE_ROLE_KEY в .env.local.')
    console.log('   Добавь их (адрес проекта + сервисный ключ) и запусти снова.')
    process.exit(0)
  }
  console.log('✅ Ключи на месте.')

  const before = await countVacancies()
  console.log(`   Сейчас в копилке вакансий: ${before}`)

  const testRow: RawVacancy = {
    source: 'selftest' as RawVacancy['source'],
    sourceId: `t-${Date.now()}`,
    profession: 'Тест',
    professionRaw: 'Тест',
    title: 'Проверка связи',
    employer: null,
    salary: { from: null, to: null, currency: 'USD' },
    location: { city: null, country: 'RU', remote: true },
    skills: ['test'],
    text: 'self-test',
    url: null,
    postedAt: new Date(),
    fetchedAt: new Date(),
    salaryUsd: 1000,
    market: 'cis',
    grade: null,
  }

  console.log('   Пишу тестовую запись …')
  await upsertVacancies([testRow])
  const after = await countVacancies()
  console.log(`   После записи: ${after} (стало на ${after - before} больше)`)

  console.log('   Удаляю тестовую запись …')
  await deleteSelftest()
  const final = await countVacancies()
  console.log(`   После очистки: ${final}`)

  if (final === before) {
    console.log('\n✅ Запись, чтение и удаление работают. Копилка готова к накоплению.\n')
  } else {
    console.log('\n⚠ Счётчик не вернулся к исходному — проверь вручную (возможно, остались тестовые строки).\n')
  }
}

main().catch((e) => {
  console.error('\n❌ Ошибка проверки копилки:', e)
  process.exit(1)
})
