/**
 * Уровни навыка по грейдам — методология v2.
 *
 * ── Что меняем и почему ────────────────────────────────────────────────
 * Раньше три уровня навыка (базовый / уверенный / экспертный) считались как
 * ОДНА надбавка, умноженная на 0.3 / 0.6 / 1.0. Эти множители были взяты из
 * головы: вакансия не сообщает «уровень владения навыком», и мы его не
 * измеряли. То есть звёзды были оформлением, а не данными.
 *
 * Теперь уровни привязаны к ГРЕЙДУ вакансии (junior / middle / senior),
 * который реально есть в данных Hirify. Логика:
 *   - junior  → «Базовый»
 *   - middle  → «Уверенный»
 *   - senior  → «Экспертный»
 * Для каждой полосы надбавку за навык считаем регрессией ОТДЕЛЬНО — по
 * вакансиям этого грейда. Пользователь выбирает свой грейд и видит надбавку,
 * посчитанную по таким же, как он, вакансиям.
 *
 * Полосу показываем, только если в ней ≥ 30 вакансий с этим навыком. Иначе
 * выдумывать цифру нельзя — полоса остаётся пустой.
 *
 * См. METHODOLOGY.md → «Уровни навыка ("звёзды") — по грейдам».
 */

import type { RawVacancy } from '../sources/types'
import { skillPremiums, MIN_SKILL_SAMPLE, type SkillPremium } from './regression'

/** Три грейдовые полосы методологии. lead/principal сворачиваем в senior. */
export type GradeBand = 'junior' | 'middle' | 'senior'

export const BAND_ORDER: GradeBand[] = ['junior', 'middle', 'senior']

/** Соответствие полосы и «звёздного» уровня в выходном JSON (для фронта). */
export const BAND_TO_LEVEL: Record<GradeBand, 'basic' | 'confident' | 'expert'> = {
  junior: 'basic',
  middle: 'confident',
  senior: 'expert',
}

/**
 * Маркеры грейда (подстроки, регистр игнорируем). Проверяются по порядку:
 * сначала senior (там «lead», «head», «старший»), потом junior, потом middle.
 * Если ничего не совпало — возвращаем null: грейд неизвестен, в полосы не
 * кладём (не угадываем).
 */
const SENIOR_MARKERS = [
  'senior', 'sr.', 'sr ', 'lead', 'principal', 'head', 'teamlead', 'team lead',
  'старший', 'синьор', 'сеньор', 'ведущий', 'тимлид', 'руковод',
]
const JUNIOR_MARKERS = [
  'junior', 'jr.', 'jr ', 'intern', 'trainee', 'entry',
  'джуниор', 'джун', 'стажер', 'стажёр', 'начинающ', 'младший',
]
const MIDDLE_MARKERS = [
  'middle', 'mid-', 'mid ', 'regular', 'миддл', 'мидл', 'средний',
]

function hasAny(s: string, markers: string[]): boolean {
  for (const m of markers) if (s.includes(m)) return true
  return false
}

/** Нормализовать ГОТОВУЮ метку грейда (поле `grade` из источника) в полосу. */
export function normalizeGrade(grade: string | null | undefined): GradeBand | null {
  if (!grade) return null
  const g = grade.trim().toLowerCase()
  if (!g) return null
  if (hasAny(g, SENIOR_MARKERS)) return 'senior'
  if (hasAny(g, JUNIOR_MARKERS)) return 'junior'
  if (hasAny(g, MIDDLE_MARKERS)) return 'middle'
  return null
}

/**
 * Определить грейд из НАЗВАНИЯ вакансии, когда источник его не проставил.
 *
 * Почему только из заголовка (а не из мягких фраз в тексте вроде «важно
 * базовое понимание»): уровень в названии — однозначный сигнал («Senior
 * Copywriter», «Старший редактор», «Junior»), ошибиться почти нельзя. Мягкие
 * формулировки в требованиях редкие, расплывчатые и непроверяемые — по ним
 * проставлять уровень нельзя, иначе под «точной» цифрой окажется пара
 * случайных вакансий (это против главного принципа проекта). Поэтому здесь
 * только заголовок и только высокоточные слова.
 *
 * Регулярки с границами слова, чтобы «senior» не цеплялось внутри других слов.
 * Отдельно обходим ложного друга «lead»: в «lead generation / lead magnet»
 * это про лиды, а не про уровень — такие НЕ считаем за senior.
 */
const TITLE_SENIOR: RegExp[] = [
  /\bsenior\b/, /\bsr\.?\b/, /\bprincipal\b/, /\bhead of\b/,
  /\bteam ?lead\b/, /\btech ?lead\b/, /\bтимлид\b/, /\bтех\.?\s?лид\b/,
  /старш/, /ведущ/, /синьор/, /сеньор/, /руковод/, /главный редактор/,
]
const TITLE_JUNIOR: RegExp[] = [
  /\bjunior\b/, /\bjr\.?\b/, /\bintern\b/, /\btrainee\b/, /\bentry[- ]level\b/,
  /джуниор/, /\bджун\b/, /стаж[её]р/, /младш/, /начинающ/,
]
const TITLE_MIDDLE: RegExp[] = [/\bmiddle\b/, /\bмиддл\b/, /\bмидл\b/]

/** «lead» как уровень, но не «lead generation / lead magnet / лидген». */
function isSeniorLead(t: string): boolean {
  if (!/\blead\b/.test(t)) return false
  if (/lead\s*(gen|generation|magnet)/.test(t)) return false
  if (/лидоген|лидген|генерац\w*\s+лид/.test(t)) return false
  return true
}

export function gradeBandFromText(title: string | null | undefined): GradeBand | null {
  const t = (title ?? '').toLowerCase()
  if (!t) return null
  // Порядок важен: senior проверяем первым (в «Senior/Middle» победит senior).
  if (TITLE_SENIOR.some((r) => r.test(t)) || isSeniorLead(t)) return 'senior'
  if (TITLE_JUNIOR.some((r) => r.test(t))) return 'junior'
  if (TITLE_MIDDLE.some((r) => r.test(t))) return 'middle'
  return null
}

/**
 * Грейд вакансии: сначала готовая метка источника (`grade`), затем —
 * вытащенный из названия. null — уровень неизвестен (не угадываем).
 */
export function gradeBandOf(v: RawVacancy): GradeBand | null {
  return normalizeGrade(v.grade) ?? gradeBandFromText(v.title)
}

/** Разложить вакансии по грейдовым полосам (вакансии без грейда отбрасываем). */
export function splitByGrade(vacancies: RawVacancy[]): Record<GradeBand, RawVacancy[]> {
  const out: Record<GradeBand, RawVacancy[]> = { junior: [], middle: [], senior: [] }
  for (const v of vacancies) {
    const band = gradeBandOf(v)
    if (band) out[band].push(v)
  }
  return out
}

export interface BandResult {
  band: GradeBand
  /** Регрессия не сошлась в этой полосе (мало данных) — премии не считаем. */
  ok: boolean
  reason?: string
  /** Сколько вакансий в полосе. */
  n: number
  /** Значимые надбавки навыков этой полосы (count ≥ 30 и интервал не через ноль). */
  premiums: SkillPremium[]
}

export interface GradeSkillResult {
  /** Результат по каждой полосе. */
  bands: Record<GradeBand, BandResult>
  /** Сколько вакансий не попало ни в одну полосу (грейд не указан). */
  ungraded: number
}

/**
 * Посчитать надбавки навыков по каждой грейдовой полосе.
 * Внутри полосы грейд постоянен, поэтому в регрессии его не контролируем —
 * остаются навыки + регион + формат.
 */
export function skillPremiumsByGrade(vacancies: RawVacancy[]): GradeSkillResult {
  const split = splitByGrade(vacancies)
  let graded = 0
  const bands = {} as Record<GradeBand, BandResult>

  for (const band of BAND_ORDER) {
    const subset = split[band]
    graded += subset.length
    const reg = skillPremiums(subset, { reportMin: MIN_SKILL_SAMPLE })
    bands[band] = {
      band,
      ok: reg.ok,
      reason: reg.reason,
      n: subset.length,
      // Показываем только значимые: интервал не через ноль И count ≥ 30 в полосе.
      premiums: reg.ok ? reg.premiums.filter((p) => p.significant) : [],
    }
  }

  return { bands, ungraded: vacancies.length - graded }
}

// ============================================================
// СБОРКА «ЗВЁЗД» ДЛЯ JSON (для слоя показа / интеграции)
// ============================================================

export interface SkillLevelImpact {
  /** Надбавка в долях (например 0.15 = +15 %). null — полоса не показывается. */
  pct: number | null
  /** Надбавка в рублях от базы полосы. null — полоса не показывается. */
  rub: number | null
  /** Сколько вакансий с навыком в этой полосе (для прозрачности). */
  count: number
}

export interface SkillLevels {
  skill: string
  basic: SkillLevelImpact // junior
  confident: SkillLevelImpact // middle
  expert: SkillLevelImpact // senior
}

/**
 * Превратить грейдовые надбавки в структуру уровней basic/confident/expert
 * для одного навыка. `bandMedianRub` — медиана зарплаты соответствующей
 * полосы в рублях (база, от которой считаем рублёвую надбавку). Полосы без
 * значимой надбавки или без медианы дают null — фронт их не подсвечивает.
 *
 * Замечание для интеграции: имя навыка в разных полосах может отличаться
 * написанием (регистр) — склейку делаем по lowercase снаружи. Здесь же на
 * вход уже приходят надбавки конкретного навыка по полосам.
 */
export function buildSkillLevels(
  skillName: string,
  byBand: Partial<Record<GradeBand, { pct: number } | null>>,
  bandMedianRub: Partial<Record<GradeBand, number>>,
): SkillLevels {
  const make = (band: GradeBand, count: number): SkillLevelImpact => {
    const entry = byBand[band]
    const base = bandMedianRub[band]
    if (!entry || typeof base !== 'number') return { pct: null, rub: null, count }
    return { pct: entry.pct, rub: entry.pct * base, count }
  }
  return {
    skill: skillName,
    basic: make('junior', 0),
    confident: make('middle', 0),
    expert: make('senior', 0),
  }
}
