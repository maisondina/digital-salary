/**
 * СЕРВЕРНЫЙ АВТОСБОР — Vercel Cron дёргает этот адрес раз в день и складывает
 * свежие вакансии из Hirify в копилку (Supabase). Работает на сервере, БЕЗ
 * компьютера Дины — это и есть «копится само, даже когда ноут выключен».
 *
 * Почему отдельно от планировщика Cowork: тот работает, только пока открыто
 * приложение Claude. Этот — настоящий серверный cron.
 *
 * Что делает (дёшево, без ИИ): тянет несколько свежих страниц по обоим рынкам и
 * upsert'ит в таблицу vacancies (дубли невозможны: UNIQUE(source, source_id)).
 * Пересчёт витрины (классификация + JSON) тут НЕ делаем — на сервере файловая
 * система только для чтения; витрину пересобираем еженедельно (планировщик/вручную).
 *
 * Берём ОГРАНИЧЕННОЕ число страниц, чтобы уложиться в лимит времени serverless-
 * функции. Свежие вакансии Hirify отдаёт первыми, поэтому свежесть покрываем.
 *
 * Безопасность: маршрут отвечает, только если пришёл правильный секрет. Vercel
 * Cron автоматически шлёт заголовок `Authorization: Bearer <CRON_SECRET>`, если
 * в проекте задана переменная CRON_SECRET. Без секрета — 401.
 *
 * Переменные окружения на Vercel: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * HIRIFY_API_KEY, HIRIFY_API_BASE_URL, CRON_SECRET.
 */

import { NextResponse } from 'next/server'
import { hirifySource } from '@/lib/sources/hirify'
import { isStoreConfigured, upsertVacancies, countVacancies } from '@/lib/db/vacancyStore'
import type { Market } from '@/lib/sources/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60 // секунд — потолок выполнения функции

// Сколько свежих страниц забираем за один запуск (≈15 вакансий на страницу).
// Подобрано, чтобы уложиться в ~60 сек. Сбор идемпотентен — добор завтра не страшен.
const PAGES: Record<Market, number> = { cis: 40, international: 25 }

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false // без заданного секрета маршрут закрыт
  const auth = request.headers.get('authorization') || ''
  return auth === `Bearer ${secret}`
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }
  if (!isStoreConfigured()) {
    return NextResponse.json({ ok: false, error: 'store_not_configured' }, { status: 500 })
  }
  if (!process.env.HIRIFY_API_KEY) {
    return NextResponse.json({ ok: false, error: 'no_hirify_key' }, { status: 500 })
  }

  const started = Date.now()
  const before = await countVacancies()
  const perMarket: Record<string, number> = {}

  for (const market of ['cis', 'international'] as Market[]) {
    try {
      const raw = await hirifySource.fetch({
        profession: '(вся ниша)',
        market,
        includeNoSalary: true,
        noSkillFilter: true,
        maxPages: PAGES[market],
      })
      await upsertVacancies(raw)
      perMarket[market] = raw.length
    } catch (e) {
      perMarket[market] = -1
      console.error(`[cron/collect] ошибка на рынке ${market}:`, (e as Error).message)
    }
  }

  const after = await countVacancies()
  return NextResponse.json({
    ok: true,
    fetched: perMarket,
    store: { before, after, added: after - before },
    elapsed_ms: Date.now() - started,
  })
}
