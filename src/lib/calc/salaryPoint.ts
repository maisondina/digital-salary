/**
 * Одна точка зарплаты на вакансию — из исходной вилки, а не из чужих пересчётов.
 *
 * Почему не salary_in_usd от Hirify:
 *   1) в декабре 2026 у международных вакансий в этом поле оказалась МЕСЯЧНАЯ
 *      сумма от годовой вилки (60 000–70 000 USD → 5 417), а у части — часовая
 *      ставка ×160; в мае–июле там была годовая сумма. Период поля менялся;
 *   2) рубли Hirify переводит в доллары по своему курсу, обратный перевод по
 *      нашему курсу искажал рублёвые медианы.
 * Поэтому точку считаем сами: середина вилки (одна граница — как есть),
 * период определяем по величине годовой суммы в долларах.
 *
 * Широкие вилки НЕ выкидываем: у крупных компаний вилка законно покрывает
 * несколько городов и грейдов. Вместо отсева — меньший вес (rangeWeight).
 */

import { toRub, toUsd, USD_RUB as USD_RUB_FOR_POINT } from '../fx'

export type Period = 'year' | 'month' | 'day' | 'hour'

export interface RangeLike {
  from: number | null
  to: number | null
  currency: string
}

/** Середина вилки; одна граница — как есть; нет вилки — null. */
export function midpoint(r: RangeLike): number | null {
  const ok = (x: number | null): x is number => typeof x === 'number' && x > 0
  if (ok(r.from) && ok(r.to)) return (r.from + r.to) / 2
  if (ok(r.from)) return r.from
  if (ok(r.to)) return r.to
  return null
}

/** Множители перевода в год (40 ч в неделю, 52 недели, 21,7 рабочих дня в месяц). */
export const TO_YEAR: Record<Period, number> = { year: 1, month: 12, day: 260, hour: 2080 }

/**
 * Период международной вакансии по сумме в долларах (как она записана в вилке).
 * Пороги выбраны так, чтобы зоны не пересекались для реальных зарплат:
 *   < 200 — ставка в час; 200–1 500 — в день; 1 500–15 000 — в месяц;
 *   15 000–30 000 — спорно (низкая годовая или высокая месячная) → null, не считаем;
 *   ≥ 30 000 — в год.
 */
export function detectPeriod(usdAmount: number): Period | null {
  if (usdAmount < 200) return 'hour'
  if (usdAmount < 1_500) return 'day'
  if (usdAmount < 15_000) return 'month'
  if (usdAmount < 30_000) return null
  return 'year'
}

/**
 * Валюты стран, где годовая зарплата сама по себе бывает 2–15 тыс. $ — по величине
 * суммы её не отличить от месячной (600 $ в месяц на Филиппинах ≠ ставка в день).
 * Для них период угадывать нельзя: только если источник указал его явно.
 */
export const NO_GUESS_CURRENCIES = new Set(['INR', 'PHP', 'PKR', 'BDT', 'NGN', 'VND', 'IDR', 'EGP', 'KZT', 'UAH', 'BYN', 'RUB'])

/** Годовая зарплата в USD для международной вакансии; null — не считаем. */
export function annualUsd(r: RangeLike, period?: Period | null): number | null {
  const mid = midpoint(r)
  if (mid === null) return null
  const usd = toUsd(mid, r.currency)
  if (usd === null) return null
  if (period) return usd * TO_YEAR[period] // источник указал период — верим ему
  if (NO_GUESS_CURRENCIES.has((r.currency ?? '').toUpperCase())) return null
  const p = detectPeriod(usd)
  // Зона «в день» (200–1 500 $) без явного периода неоднозначна: 800–1 200 $
  // бывают и месячной зарплатой — угадывание давало 260–360k $ в год.
  if (p === 'day') return null
  return p === null ? null : usd * TO_YEAR[p]
}

/** Месячная зарплата в рублях для вакансии СНГ (рубли — без конвертации); null — не считаем. */
export function monthlyRub(r: RangeLike): number | null {
  const mid = midpoint(r)
  if (mid === null) return null
  return toRub(mid, r.currency)
}

/**
 * Вес вакансии в медиане по ширине вилки: узкая (до 1,5×) — 1,
 * дальше убывает как 1 / (1 + ln(max/min / 1,5)). Вилка 50–150k получает ≈0,6,
 * а не вылетает из выборки.
 */
export function rangeWeight(r: RangeLike): number {
  if (!(r.from && r.to && r.from > 0 && r.to >= r.from)) return 1
  const ratio = r.to / r.from
  if (ratio <= 1.5) return 1
  return 1 / (1 + Math.log(ratio / 1.5))
}

/**
 * Единое поле salaryUsd для расчётов:
 *   • международный рынок — годовая сумма в USD (annualUsd);
 *   • СНГ — месячная сумма, переведённая в USD по НАШЕМУ курсу, чтобы обратный
 *     перевод в рубли (× USD_RUB) давал исходные рубли без искажений.
 * Вилки нет — берём то, что дал источник (fallbackUsd), только для СНГ;
 * для международного рынка без вилки период не определить — null.
 */
export function salaryUsdFor(market: 'cis' | 'international', r: RangeLike, fallbackUsd: number | null): number | null {
  if (market === 'international') return annualUsd(r)
  const rub = monthlyRub(r)
  if (rub !== null) return rub / USD_RUB_FOR_POINT
  return typeof fallbackUsd === 'number' && fallbackUsd > 0 ? fallbackUsd : null
}
