/**
 * Расчёт одной профессии по накопленным вакансиям (из копилки).
 *
 * Собирает воедино методологию v2:
 *   • ДЕНЬГИ (медиана p25/median/p75 + цена навыка) — по АДАПТИВНОМУ окну:
 *     берём самое свежее окно из 30/60/90/180 дней, в котором набирается порог
 *     вакансий с зарплатой. У частых профессий окно узкое (свежо), у редких
 *     (UX-редактор) — само расширяется. База и проценты надбавки — по ОДНОМУ
 *     окну, поэтому согласованы. Период всегда возвращаем наружу.
 *   • СПРОС (популярность навыков, уровень, сила требования) — по 180 дням,
 *     отдельной осью; денег не касается.
 *
 * Модуль ЧИСТЫЙ: на вход — уже классифицированные и очищенные вакансии этой
 * профессии (классификацию и нормализацию навыков делает ИИ снаружи, чтобы
 * здесь не было сети и всё тестировалось). Уровень/силу требования (тоже ИИ)
 * наслаивает вызывающий скрипт поверх результата.
 *
 * См. METHODOLOGY.md → «Окна актуальности», «Цена навыка», «Уровни».
 */

import type { RawVacancy } from '../sources/types'
import { computeMarketStats, MIN_MARKET_SAMPLE, SMALL_SAMPLE_NOTE_BELOW, type MarketStats } from './marketStats'
import { skillPremiums, type SkillPremium } from './regression'
import { rankSkills, type RankedSkill, type SkillOverride } from './skillRanking'

/**
 * Окно спроса и самое широкое денежное окно (дни). По умолчанию 180; можно
 * расширить через VITRINA_WINDOW_DAYS — так сделано 18.12.2026, когда в базе
 * оказалась дыра за август–октябрь (сбор не работал) и 180 дней давали
 * случайные выборки по 8–17 вакансий.
 */
export const DEMAND_WINDOW_DAYS = Number(process.env.VITRINA_WINDOW_DAYS) > 0 ? Number(process.env.VITRINA_WINDOW_DAYS) : 180
/** Шаги адаптивного денежного окна (дни). Берём первое, где набирается MONEY_TARGET. */
export const MONEY_WINDOWS = [...new Set([30, 60, 90, 180, DEMAND_WINDOW_DAYS])].filter((w) => w <= DEMAND_WINDOW_DAYS).sort((a, b) => a - b)
/**
 * Сколько вакансий с зарплатой стараемся набрать, расширяя окно. Раньше окно
 * останавливалось на первых 5 вакансиях (порог показа) — и медиана считалась
 * по 5–8 точкам при сотнях доступных за более длинный срок.
 */
export const MONEY_TARGET = 30

function ageDays(v: RawVacancy, now: number): number {
  if (!v.postedAt) return Infinity
  return (now - v.postedAt.getTime()) / 86_400_000
}

export interface MoneyResult extends MarketStats {
  /** Какое окно (дней) выбрано адаптивно. */
  windowDays: number
  /** Показать пометку «выборка небольшая» (sampleSize < 100). */
  smallSampleNote: boolean
}

export interface ProfessionSkill {
  name: string
  /** Популярность: доля вакансий профессии (за окно спроса), где навык встречается. */
  frequency: number
  count: number
  /** Цена навыка: надбавка, если посчиталась значимо по денежному окну. */
  price: { pct: number; significant: boolean } | null
}

export interface ProfessionResult {
  profession: string
  /** Сколько вакансий профессии за окно спроса (180 дн.) — основа для навыков. */
  demandSampleSize: number
  /** Деньги по адаптивному окну. null — нет ни одной вакансии с зарплатой. */
  money: MoneyResult | null
  /** Топ навыков по популярности (за окно спроса) + цена (за денежное окно). */
  skills: ProfessionSkill[]
}

/**
 * Выбрать денежное окно: самое узкое из MONEY_WINDOWS, где вакансий с зарплатой
 * ≥ порога. Если ни одно не дотягивает — берём самое широкое (180), пусть с
 * пометкой недостатка. Возвращает выбранное окно и вакансии в нём.
 */
export function pickMoneyWindow(
  salaried: RawVacancy[],
  now = Date.now(),
  minSample = Math.max(MIN_MARKET_SAMPLE, MONEY_TARGET),
): { windowDays: number; vacancies: RawVacancy[] } {
  let last: { windowDays: number; vacancies: RawVacancy[] } = { windowDays: MONEY_WINDOWS[0], vacancies: [] }
  for (const w of MONEY_WINDOWS) {
    const inWin = salaried.filter((v) => ageDays(v, now) < w)
    last = { windowDays: w, vacancies: inWin }
    if (inWin.length >= minSample) return last
  }
  // Ни одно окно не набрало порог — отдаём самое широкое (что есть).
  return last
}

/**
 * Полный расчёт профессии.
 * @param vacancies  классифицированные как эта профессия, навыки уже очищены
 *                   (cleanVacancySkills). Включают и без зарплаты — для навыков.
 * @param profession канонический ключ.
 * @param opts.now   точка отсчёта возраста (для тестов).
 * @param opts.topN  сколько навыков в топ (по умолчанию 9).
 */
export function computeProfession(
  vacancies: RawVacancy[],
  profession: string,
  opts: { now?: number; topN?: number; skillOverride?: SkillOverride } = {},
): ProfessionResult {
  const now = opts.now ?? Date.now()
  const topN = opts.topN ?? 9

  // Окно спроса: вакансии профессии не старше 180 дней.
  const demand = vacancies.filter((v) => ageDays(v, now) < DEMAND_WINDOW_DAYS)

  // --- ДЕНЬГИ (адаптивное окно) ---
  const salaried = demand.filter((v) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0)
  let money: MoneyResult | null = null
  let moneyVacancies: RawVacancy[] = []
  if (salaried.length > 0) {
    const picked = pickMoneyWindow(salaried, now)
    moneyVacancies = picked.vacancies
    const stats = computeMarketStats(moneyVacancies, 'cis')
    money = {
      ...stats,
      windowDays: picked.windowDays,
      smallSampleNote: stats.sufficient && stats.sampleSize < SMALL_SAMPLE_NOTE_BELOW,
    }
  }

  // --- ЦЕНА НАВЫКА (по тому же денежному окну) ---
  const premiumByName = new Map<string, SkillPremium>()
  if (moneyVacancies.length > 0) {
    const reg = skillPremiums(moneyVacancies, { reportMin: MIN_MARKET_SAMPLE })
    if (reg.ok) for (const p of reg.premiums) premiumByName.set(p.skill.toLowerCase(), p)
  }

  // --- ПОПУЛЯРНОСТЬ (окно спроса) ---
  const ranked: RankedSkill[] = rankSkills(demand, profession, topN, opts.skillOverride)
  const skills: ProfessionSkill[] = ranked.map((r) => {
    const prem = premiumByName.get(r.name.toLowerCase())
    return {
      name: r.name,
      frequency: r.frequency,
      count: r.count,
      price: prem ? { pct: prem.pct, significant: prem.significant } : null,
    }
  })

  return {
    profession,
    demandSampleSize: demand.length,
    money,
    skills,
  }
}
