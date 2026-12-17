/**
 * ПРИБЛИЗИТЕЛЬНАЯ цена навыка — «в среднем по рынку на X% больше».
 *
 * Подход (по согласованию с Диной, см. SKILL_PRICING_IDEAS.md):
 *  - НЕ строгая регрессия со значимостью (для ориентира она не нужна и требует
 *    тысяч вакансий), а простое сравнение средних, но устойчивое за счёт МАКСИМУМА
 *    данных: считаем по ВСЕМ профессиям и ОБОИМ рынкам сразу.
 *  - Чтобы складывать разные профессии/рынки, каждую зарплату НОРМИРУЕМ на медиану
 *    её профессии-рынка: rel = salaryUsd / медиана(профессия, рынок). Тогда rel —
 *    безразмерная «во сколько раз выше/ниже типичного», и её можно объединять.
 *  - Цена навыка = медиана(rel у вакансий с навыком) − 1, в процентах.
 *
 * Честность:
 *  - это ОРИЕНТИР «в среднем по рынку», не гарантия лично пользователю (корреляция);
 *  - показываем ТОЛЬКО положительные надбавки (навык, у которого медиана ниже, —
 *    это не «навык снижает зарплату», а корреляция с дешёвым сегментом; такое не
 *    показываем, навык остаётся в списке без ценника);
 *  - порог по числу вакансий низкий (рекоменд. Игоря), т.к. данных много за счёт
 *    объединения; на тонких навыках всё равно прячем;
 *  - округляем и ставим потолок, чтобы не выдавать дикие выбросы.
 */

import type { RawVacancy } from '../sources/types'

export const SKILL_PREMIUM_MIN_N = 12 // минимум вакансий с навыком (по всей нише)
export const SKILL_PREMIUM_MIN_PCT = 0.03 // ниже +3% считаем «без надбавки»
export const SKILL_PREMIUM_CAP = 0.6 // потолок отображаемой надбавки (+60%)

function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export interface SkillAvgPremium {
  /** Доля: 0.15 = +15%. Уже отфильтровано (только положительные ≥ порога) и с потолком. */
  pct: number
  /** На скольких вакансиях ниши основано. */
  n: number
}

/**
 * Посчитать приблизительные надбавки навыков по объединённой выборке.
 * @param vacancies зарплатные вакансии ВСЕХ профессий и рынков; у каждой проставлены
 *                  `profession` (классифицированная), `market`, `salaryUsd`, `skills`
 *                  (уже канонические имена из словаря).
 * @returns карта `каноническое имя навыка → надбавка` ТОЛЬКО для навыков, прошедших порог.
 */
export function computeSkillAvgPremiums(vacancies: RawVacancy[]): Map<string, SkillAvgPremium> {
  const salaried = vacancies.filter((v) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0)

  // 1) Медиана по (профессия + рынок) — база нормировки.
  const groupVals = new Map<string, number[]>()
  const groupKey = (v: RawVacancy) => `${v.profession}__${v.market ?? 'cis'}`
  for (const v of salaried) {
    const k = groupKey(v)
    if (!groupVals.has(k)) groupVals.set(k, [])
    groupVals.get(k)!.push(v.salaryUsd as number)
  }
  const groupMedian = new Map<string, number>()
  for (const [k, xs] of groupVals) groupMedian.set(k, median(xs))

  // 2) Нормированная зарплата каждой вакансии.
  const rel = new Map<RawVacancy, number>()
  for (const v of salaried) {
    const base = groupMedian.get(groupKey(v)) ?? 0
    if (base > 0) rel.set(v, (v.salaryUsd as number) / base)
  }

  // 3) Для каждого навыка — медиана нормированных зарплат у вакансий с ним.
  const bySkill = new Map<string, number[]>()
  for (const v of salaried) {
    const r = rel.get(v)
    if (r === undefined) continue
    for (const s of new Set(v.skills)) {
      if (!bySkill.has(s)) bySkill.set(s, [])
      bySkill.get(s)!.push(r)
    }
  }

  const out = new Map<string, SkillAvgPremium>()
  for (const [skill, rels] of bySkill) {
    const n = rels.length
    if (n < SKILL_PREMIUM_MIN_N) continue
    let pct = median(rels) - 1
    if (pct < SKILL_PREMIUM_MIN_PCT) continue // отрицательные и почти-нулевые не показываем
    if (pct > SKILL_PREMIUM_CAP) pct = SKILL_PREMIUM_CAP
    out.set(skill, { pct, n })
  }
  return out
}

/**
 * Комбинированная надбавка за НАБОР навыков — с убывающей отдачей и потолком.
 * Самая большая учитывается полностью, следующая — вдвое слабее, и т. д.
 * Это «ориентир», а не точная сумма (навыки пересекаются).
 */
export function combinePremiums(pcts: number[], cap = 0.4): number {
  const sorted = [...pcts].filter((p) => p > 0).sort((a, b) => b - a)
  let total = 0
  for (let i = 0; i < sorted.length; i++) total += sorted[i] * Math.pow(0.5, i)
  return Math.min(total, cap)
}
