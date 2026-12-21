'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { estimate, type ProfessionView } from '@/lib/view'

/**
 * Экран калькулятора для обоих рынков. Главная идея продукта — «какой навык
 * сколько стоит», поэтому навыки в центре экрана, а у каждого — две честные
 * цифры: сколько вакансий его требуют и подтверждена ли надбавка.
 * Ничего не прыгает: высоты блоков с цифрами фиксированы, подсказки не
 * всплывают поверх (требование Дины к интерфейсам).
 */

export interface Strings {
  lang: 'ru' | 'en'
  title: string
  subtitle: string
  professionLabel: string
  /** Переключатель языка и рынка: RU — Россия и СНГ, EN — весь мир. */
  lang_switch: { ru: string; en: string; caption: string }
  rangeTitle: (sample: number, months: number) => string
  low: string
  median: string
  high: string
  perPeriod: string
  remote: (pct: number) => string
  skillsTitle: string
  /** Одна строка: по какому принципу навыки стоят в таком порядке. */
  skillsOrder: string
  demand: (pct: number) => string
  premiumUp: (pct: number) => string
  premiumDown: (pct: number) => string
  resultTitle: string
  resultNone: string
  resultNoVerified: string
  resultRange: (low: string, high: string) => string
  resultBecause: (names: string) => string
  insufficient: (sample: number) => string
  small: string
  footer: (source: string, date: string) => string
  about: { href: string; label: string }
  author: { href: string; label: string }
  money: (n: number) => string
  date: (iso: string) => string
}

export function Calculator({
  professions,
  strings: t,
  roundTo,
  minSample,
  smallBelow = 30,
}: {
  professions: Array<{ key: string; name: string; view: ProfessionView | null; sample: number }>
  strings: Strings
  roundTo: number
  minSample: number
  smallBelow?: number
}) {
  const [key, setKey] = useState(professions[0]?.key ?? '')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const current = professions.find((p) => p.key === key) ?? professions[0]
  const view = current?.view ?? null

  const result = useMemo(() => (view ? estimate(view, selected, roundTo) : null), [view, selected, roundTo])

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })


  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <header className="bg-white border-b">
        <div className="max-w-5xl mx-auto px-4 pt-5 pb-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-xl font-semibold">{t.title}</div>
              <div className="text-sm text-gray-500">{t.subtitle}</div>
            </div>
            <div className="text-right shrink-0">
              <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden text-sm" role="group" aria-label="Язык и рынок / Language and market">
                {t.lang === 'ru' ? (
                  <span className="px-3 py-1.5 bg-gray-900 text-white">{t.lang_switch.ru}</span>
                ) : (
                  <Link href="/" className="px-3 py-1.5 bg-white hover:bg-gray-100">{t.lang_switch.ru}</Link>
                )}
                {t.lang === 'en' ? (
                  <span className="px-3 py-1.5 bg-gray-900 text-white">{t.lang_switch.en}</span>
                ) : (
                  <Link href="/en" className="px-3 py-1.5 bg-white hover:bg-gray-100">{t.lang_switch.en}</Link>
                )}
              </div>
              <div className="mt-1 text-xs text-gray-500">{t.lang_switch.caption}</div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label={t.professionLabel}>
            {professions
              .filter((p) => p.view && p.sample >= minSample)
              .map((p) => (
                <button
                  key={p.key}
                  type="button"
                  role="radio"
                  aria-checked={p.key === key}
                  onClick={() => {
                    setKey(p.key)
                    setSelected(new Set())
                  }}
                  className={`px-3 py-1.5 rounded-full border text-sm transition-colors ${p.key === key ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-300 hover:border-gray-400'}`}
                >
                  {p.name}
                </button>
              ))}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-10">
        {!view || current.sample < minSample ? (
          <div className="bg-white border rounded-2xl p-8 text-gray-700">{t.insufficient(current?.sample ?? 0)}</div>
        ) : (
          <>
            {/* Вилка рынка */}
            <section className="bg-white border rounded-2xl p-6 md:p-8">
              <div className="text-sm text-gray-500 mb-4">
                {t.rangeTitle(view.sample, Math.round(view.windowDays / 30))}
                {view.sample < smallBelow ? <span className="ml-2 px-2 py-0.5 rounded bg-amber-50 text-amber-800">{t.small}</span> : null}
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-center">
                <div className="col-span-2 md:col-span-1 md:order-2">
                  <div className="text-xs text-gray-500">{t.median}</div>
                  <div className="text-4xl md:text-5xl tabular-nums text-blue-700 whitespace-nowrap">{t.money(view.median)}</div>
                </div>
                <div className="md:order-1">
                  <div className="text-xs text-gray-500">{t.low}</div>
                  <div className="text-xl md:text-3xl tabular-nums whitespace-nowrap">{t.money(view.p25)}</div>
                </div>
                <div className="md:order-3">
                  <div className="text-xs text-gray-500">{t.high}</div>
                  <div className="text-xl md:text-3xl tabular-nums whitespace-nowrap">{t.money(view.p75)}</div>
                </div>
              </div>
              <div className="mt-2 text-center text-sm text-gray-500">{t.perPeriod}</div>
              {typeof view.remoteShare === 'number' && view.remoteShare > 0 && (
                <div className="mt-4 text-center text-sm text-gray-600">{t.remote(Math.round(view.remoteShare * 100))}</div>
              )}
            </section>

            {/* Навыки */}
            <section className="mt-10">
              <h2 className="text-2xl font-semibold">{t.skillsTitle}</h2>
              <p className="text-sm text-gray-500 mt-1 mb-5">{t.skillsOrder}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {view.skills.map((s) => {
                  const on = selected.has(s.id)
                  const p = s.premium
                  const freq = Math.round(s.frequency * 100)
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => toggle(s.id)}
                      aria-pressed={on}
                      className={`text-left border-2 rounded-xl p-4 h-[104px] flex flex-col justify-between transition-colors ${on ? 'border-blue-600 bg-blue-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-base leading-snug">{s.name}</span>
                        {p ? (
                          <span className={`shrink-0 px-2 py-0.5 rounded text-sm tabular-nums ${p.pct >= 0 ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>
                            {p.pct >= 0 ? t.premiumUp(Math.round(p.pct * 100)) : t.premiumDown(Math.round(-p.pct * 100))}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="flex-1 h-1.5 rounded-full bg-gray-100 overflow-hidden" aria-hidden>
                          <div className={`h-full rounded-full ${on ? 'bg-blue-600' : 'bg-gray-400'}`} style={{ width: `${Math.max(freq, 2)}%` }} />
                        </div>
                        <span className="text-sm text-gray-500 tabular-nums whitespace-nowrap">{t.demand(freq)}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </section>

            {/* Итог */}
            <section className="mt-10 bg-white border rounded-2xl p-6 md:p-8 min-h-[168px]">
              <div className="text-sm text-gray-500">{t.resultTitle}</div>
              {selected.size === 0 ? (
                <div className="mt-3 text-gray-600">{t.resultNone}</div>
              ) : result && result.used.length > 0 ? (
                <>
                  <div className="mt-2 text-4xl md:text-5xl tabular-nums">≈ {t.money(result.value)}</div>
                  <div className="mt-2 text-sm text-gray-600">{t.resultRange(t.money(result.low), t.money(result.high))}</div>
                  <div className="mt-1 text-sm text-gray-500">{t.resultBecause(result.used.map((s) => s.name).join(', '))}</div>
                </>
              ) : (
                <div className="mt-3 text-gray-600">{t.resultNoVerified}</div>
              )}
            </section>

          </>
        )}

        <footer className="mt-16 pt-8 border-t text-sm text-gray-500 flex flex-wrap justify-between gap-4">
          <div>{view ? t.footer(view.source, t.date(view.updatedAt)) : null}</div>
          <div className="flex gap-6">
            <Link href={t.about.href} className="hover:text-blue-700">
              {t.about.label}
            </Link>
            <Link href={t.author.href} className="hover:text-blue-700">
              {t.author.label}
            </Link>
            <a href="https://github.com/maisondina/digital-salary" target="_blank" rel="noopener noreferrer" className="hover:text-blue-700">
              GitHub
            </a>
          </div>
        </footer>
      </main>
    </div>
  )
}
