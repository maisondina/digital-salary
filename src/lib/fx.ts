/**
 * Курсы валют — ЕДИНСТВЕННОЕ место в коде, где они заданы.
 *
 * Раньше курс был зашит в нескольких файлах по-разному (95 в витрине, 90 в
 * спам-фильтре). Hirify переводит рубли в доллары по своему курсу (≈75 в июне,
 * ≈82,5 в декабре 2026), а витрина переводила обратно по 95 — рублёвые медианы
 * на сайте выходили завышены примерно на четверть. Теперь:
 *   • рублёвые вакансии считаем в рублях по исходной вилке, без двойной конвертации;
 *   • прочие валюты — по курсу ЦБ РФ из таблицы ниже (дата и источник рядом).
 *
 * Автотест tests/fx.test.ts запрещает объявлять курс где-то ещё.
 */

export const FX_SOURCE = 'ЦБ РФ, официальные курсы на 16.12.2026 (cbr.ru, через ppt.ru/currencies/16-12-2026)'
export const FX_DATE = '2026-12-16'

/** Рублей за 1 единицу валюты. */
export const RUB_PER: Record<string, number> = {
  RUB: 1,
  USD: 83.3603,
  USDT: 83.3603,
  EUR: 89.6457,
  GBP: 107.193,
  CHF: 96.1036,
  PLN: 20.0796,
  CAD: 57.7768,
  AUD: 53.7257,
  INR: 0.903997,
  KZT: 0.177208,
  BYN: 27.4347,
  UAH: 1.83875,
}

export const USD_RUB = RUB_PER.USD

/** Перевести сумму в рубли; null — валюта неизвестна (такую вакансию лучше не считать). */
export function toRub(amount: number, currency: string): number | null {
  const r = RUB_PER[currency?.toUpperCase?.() ?? '']
  return typeof r === 'number' ? amount * r : null
}

/** Перевести сумму в доллары; null — валюта неизвестна. */
export function toUsd(amount: number, currency: string): number | null {
  const c = currency?.toUpperCase?.() ?? ''
  if (c === 'USD' || c === 'USDT') return amount
  const rub = toRub(amount, currency)
  return rub === null ? null : rub / USD_RUB
}
