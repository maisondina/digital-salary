'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { estimate, type ProfessionView, type SkillView } from '@/lib/view'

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
  marketLabel: string
  otherMarket: { href: string; label: string }
  rangeTitle: (sample: number, months: number) => string
  low: string
  median: string
  high: string
  perPeriod: string
  remote: (pct: number) => string
  skillsTitle: string
  skillsHint: string
  demand: (pct: number) => string
  premiumUp: (pct: number) => string
  premiumDown: (pct: number) => string
  noEffect: string
  resultTitle: string
  resultNone: string
  resultNoVerified: string
  resultRange: (low: string, high: string) => string
  resultBecause: (names: string) => string
  growTitle: string
  growEmpty: string
  growAllSelected: string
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

  const grow: SkillView[] = view
    ? view.skills.filter((s) => !selected.has(s.id) && s.premium && s.premium.pct > 0).sort((a, b) => b.premium!.pct - a.premium!.pct)
    : []

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <header className="bg-white border-b">
        <div className="max-w-5xl mx-auto px-4 py-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-xl font-semibold">{t.title}</div>
            <div className="text-sm text-gray-500">{t.subtitle}</div>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className="block text-xs text-gray-500 mb-1">{t.professionLabel}</span>
              <select
                value={key}
                onChange={(e) => {
                  setKey(e.target.value)
                  setSelected(new Set())
                }}
                className="px-3 py-2 bg-white border border-gray-300 rounded-lg min-w-[220px]"
              >
                {professions.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="text-sm">
              <span className="block text-xs text-gray-500 mb-1">{t.marketLabel}</span>
              <Link href={t.otherMarket.href} className="inline-block px-3 py-2 border border-gray-300 rounded-lg bg-white hover:border-gray-400">
                {t.otherMarket.label}
              </Link>
            </div>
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
              <p className="text-gray-600 mt-1 mb-5">{t.skillsHint}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {view.skills.map((s) => {
                  const on = selected.has(s.id)
                  const p = s.premium
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => toggle(s.id)}
                      aria-pressed={on}
                      className={`text-left border-2 rounded-xl p-4 h-[112px] transition-colors ${on ? 'border-blue-600 bg-blue-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-base leading-snug">{s.name}</span>
                        <span className={`shrink-0 w-5 h-5 rounded border-2 ${on ? 'bg-blue-600 border-blue-600' : 'border-gray-300'}`} aria-hidden />
                      </div>
                      <div className="mt-2 text-sm text-gray-500">{t.demand(Math.round(s.frequency * 100))}</div>
                      <div className="mt-1 text-sm">
                        {p ? (
                          p.pct >= 0 ? (
                            <span className="px-2 py-0.5 rounded bg-green-50 text-green-800">{t.premiumUp(Math.round(p.pct * 100))}</span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800">{t.premiumDown(Math.round(-p.pct * 100))}</span>
                          )
                        ) : (
                          <span className="text-gray-400">{t.noEffect}</span>
                        )}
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

            {/* Куда расти */}
            <section className="mt-6 bg-white border rounded-2xl p-6 md:p-8">
              <div className="text-sm text-gray-500 mb-2">{t.growTitle}</div>
              {grow.length === 0 ? (
                <div className="text-gray-600">
                  {view.skills.some((s) => s.premium && s.premium.pct > 0) ? t.growAllSelected : t.growEmpty}
                </div>
              ) : (
                <ul className="space-y-1">
                  {grow.map((s) => (
                    <li key={s.id} className="flex justify-between gap-4">
                      <span>{s.name}</span>
                      <span className="text-green-800 tabular-nums">{t.premiumUp(Math.round(s.premium!.pct * 100))}</span>
                    </li>
                  ))}
                </ul>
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
