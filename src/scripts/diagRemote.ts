/** Диагностика удалёнки: сырой ответ Hirify — где спрятан формат работы. Временный. */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()

async function main() {
  const BASE = process.env.HIRIFY_API_BASE_URL || 'https://api.hirify.me/api'
  const key = process.env.HIRIFY_API_KEY as string
  const params = new URLSearchParams({
    specializations: 'marketing,content_creation',
    sources: 'telegram,hirify,hirify_recruiter',
    period: 'month',
    page: '1',
  })
  const res = await fetch(`${BASE}/partner/vacancies?${params}`, { headers: { 'X-API-Key': key, Accept: 'application/json' } })
  const json: any = await res.json()
  const data = json.data || []
  console.log('HTTP', res.status, '| вакансий на стр:', data.length)
  if (!data.length) { console.log('пусто:', JSON.stringify(json).slice(0, 300)); return }
  const v = data[0]
  console.log('\nКЛЮЧИ первой вакансии:\n', Object.keys(v).join(', '))
  console.log('\nРаспределение work_format по странице:')
  const dist: Record<string, number> = {}
  for (const x of data) { const k = JSON.stringify(x.work_format ?? null); dist[k] = (dist[k] || 0) + 1 }
  console.log(' ', JSON.stringify(dist))
  for (const f of ['work_format', 'work_type', 'format', 'remote', 'is_remote', 'employment', 'schedule']) {
    if (f in v) console.log(`  поле ${f} =`, JSON.stringify(v[f]))
  }
  console.log('\nПЕРВАЯ ВАКАНСИЯ целиком (обрез 1500):\n', JSON.stringify(v).slice(0, 1500))
}
main().catch((e) => { console.error(e); process.exit(1) })
