/**
 * ЗАПИСЬ ВИТРИНЫ — то, что читает сайт (src/data/<профессия>.json).
 *
 * Навыки берём ТОЛЬКО из контролируемого словаря (src/lib/skills/catalog.ts):
 * сырой тег приводится к канону по словарю; чего в словаре нет — на сайт НЕ идёт,
 * а попадает в отчёт «на ревью» в конце прогона. Описания уровней — из словаря
 * (выверены вручную, без ИИ-галлюцинаций). Это убирает английские огрызки, дубли
 * и самодельные названия. См. SKILLS.md.
 *
 * Цепочка: копилка (СНГ, ≤180 дн.) → грубое сито → ИИ-классификация КАЖДОЙ
 * вакансии один раз (кэш, раскладка по 8 профессиям) → по профессии:
 *   • деньги (медиана p25/median/p75) по адаптивному окну — computeProfession;
 *   • навыки по словарю: популярность (частота) + надбавка по грейдам (где значима);
 * → запись 8 JSON. Деньги в ₽ переводим здесь один раз (FX, в meta), округление 100 ₽.
 *
 * Перед «готово» обязательно: npm run verify (автопроверка витрины).
 *
 * Запуск:
 *   npm run build-vitrina
 *   npm run build-vitrina -- --prof "Таргетолог"
 *   npm run build-vitrina -- --cache-only   # классификация только из кэша (без OpenAI)
 *   npm run build-vitrina -- --dry          # не писать файлы
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal()

import * as fs from 'fs'
import * as path from 'path'
import { isStoreConfigured, readVacancies } from '../lib/db/vacancyStore'
import { filterByRelevance } from '../lib/filters/relevance'
import { filterSalaryOutliers } from '../lib/filters/outliers'
import { classifyProfession, flushClassifierCache } from '../lib/extractors/classifyProfession'
import { computeProfession, pickMoneyWindow, DEMAND_WINDOW_DAYS } from '../lib/calc/computeProfession'
import { computeMarketStats } from '../lib/calc/marketStats'
import { skillPremiumsByGrade, gradeBandOf, type GradeBand } from '../lib/calc/gradeBands'
import { lookupSkill, normSkill } from '../lib/skills/catalog'
import { getLevelDescriptions, flushLevelDescriptionsCache } from '../lib/extractors/skillLevelDescriptions'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB, FX_DATE, FX_SOURCE } from '../lib/fx'
import { salaryUsdFor } from '../lib/calc/salaryPoint'
import { professionByTitle } from '../lib/extractors/titleRules'
import { skillPremiums } from '../lib/calc/regression'

// ── Настройки ───────────────────────────────────────────────────────────────

// Курс — только из src/lib/fx.ts (дата и источник там же).
const FX_USD_RUB = USD_RUB

const PROFESSIONS = [
  'Копирайтер',
  'Редактор',
  'UX-редактор',
  'Контент-маркетолог',
  'Технический писатель',
  'SMM-специалист',
  'Таргетолог',
  'SEO-специалист',
]

const PROFESSION_FILES: Record<string, string> = {
  'Копирайтер': 'copywriter.json',
  'Редактор': 'editor.json',
  'UX-редактор': 'ux-editor.json',
  'Контент-маркетолог': 'content-marketer.json',
  'Технический писатель': 'technical-writer.json',
  'SMM-специалист': 'smm.json',
  'Таргетолог': 'targetolog.json',
  'SEO-специалист': 'seo.json',
}

/**
 * Самоназвание профессии (канон из словаря) — не показываем как навык: оно есть
 * почти в каждой вакансии и ничего не различает (как «копирайтинг» у копирайтера).
 */
const SELF_SKILLS: Record<string, string[]> = {
  'Копирайтер': ['Копирайтинг'],
  'Редактор': ['Редактура'],
  'UX-редактор': [],
  'Контент-маркетолог': ['Контент-маркетинг'],
  'Технический писатель': ['Техническая документация'],
  'SMM-специалист': ['Ведение соцсетей'],
  'Таргетолог': [],
  'SEO-специалист': ['SEO'],
}

const round100 = (n: number): number => Math.round(n / 100) * 100
const usdToRub = (usd: number): number => round100(usd * FX_USD_RUB)

function arg(flag: string): string | null {
  const i = process.argv.indexOf(flag)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null
}

const BANDS: GradeBand[] = ['junior', 'middle', 'senior']

/** Глобальный отчёт «на ревью»: сырые теги, которых нет в словаре. */
const unmapped = new Map<string, number>()

/** Заведомо НЕ навыки (язык рынка, формат, отрасли, метрики) — не сорим ими в отчёте. */
const REVIEW_NOISE = new Set(
  [
    'russian', 'русский', 'english', 'freelance', 'remote', 'удаленка', 'fulltime', 'part time',
    'marketing', 'digital marketing', 'маркетинг', 'реклама', 'pr', 'b2b', 'b2c', 'd2c',
    'startup', 'стартап', 'enterprise', 'agency', 'агентство',
    'crypto', 'cryptocurrency', 'igaming', 'gambling', 'betting', 'fintech', 'edtech', 'fashion',
    'nutra', 'beauty', 'saas', 'gamedev', 'healthtech', 'web3', 'nft', 'blockchain', 'ecommerce',
    'cpa', 'roi', 'cpl', 'cpc', 'ctr', 'cpm', 'roas', 'romi', 'kpi', 'ltv', 'drr',
  ].map(normSkill),
)

// ── Классификация всей ниши за один проход ────────────────────────────────────

async function classifyAll(candidates: RawVacancy[], cacheOnly = false): Promise<Map<string, string | null>> {
  const verdict = new Map<string, string | null>()
  let idx = 0
  let done = 0
  async function worker() {
    while (idx < candidates.length) {
      const v = candidates[idx++]
      const key = `${v.source}/${v.sourceId}`
      try {
        const r = await classifyProfession(
          { cacheKey: key, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null },
          { cacheOnly },
        )
        verdict.set(key, r.profession)
      } catch {
        verdict.set(key, null)
      }
      done++
      if (done % 100 === 0) {
        flushClassifierCache()
        console.log(`   …классифицировано ${done}/${candidates.length}`)
      }
    }
  }
  await Promise.all(Array.from({ length: 24 }, worker))
  flushClassifierCache()
  return verdict
}

// ── Приведение навыков вакансии к словарю ─────────────────────────────────────

/**
 * Вернуть копию вакансий, где skills = канонические имена из словаря (дубли в
 * пределах вакансии схлопнуты, самоназвание профессии убрано). Сырые теги, которых
 * нет в словаре, копим в `unmapped` (отчёт «на ревью») и в показ НЕ берём.
 */
function catalogClean(vacancies: RawVacancy[], profession: string): RawVacancy[] {
  const self = new Set((SELF_SKILLS[profession] ?? []).map(normSkill))
  return vacancies.map((v) => {
    const seen = new Set<string>()
    const cleaned: string[] = []
    for (const raw of v.skills) {
      const hit = lookupSkill(raw)
      if (!hit) {
        const k = normSkill(raw)
        if (k && !REVIEW_NOISE.has(k)) unmapped.set(k, (unmapped.get(k) ?? 0) + 1)
        continue
      }
      if (self.has(normSkill(hit.name))) continue
      if (seen.has(hit.name)) continue
      seen.add(hit.name)
      cleaned.push(hit.name)
    }
    return { ...v, skills: cleaned }
  })
}

/** Топ-N навыков по популярности среди уже очищенных (по словарю) вакансий. */
function rankCatalogSkills(vacancies: RawVacancy[], topN = 9): Array<{ name: string; count: number; frequency: number }> {
  const total = vacancies.length
  if (total === 0) return []
  const counts = new Map<string, number>()
  for (const v of vacancies) for (const s of new Set(v.skills)) counts.set(s, (counts.get(s) ?? 0) + 1)
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count, frequency: count / total }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'))
    .slice(0, topN)
}

// ── Сборка JSON одной профессии ───────────────────────────────────────────────

const LEVEL_LABEL = { basic: 'Базовый', confident: 'Уверенный', expert: 'Экспертный' } as const

interface SkillLevelJson {
  name: string
  description: string
  salary_impact: number | null
}
interface SkillJson {
  id: string
  name: string
  icon: string
  frequency: number
  /** true — мало вакансий упомянули навык, описания уровней ориентировочные. */
  provisional: boolean
  levels: { basic: SkillLevelJson; confident: SkillLevelJson; expert: SkillLevelJson }
  /**
   * Подтверждённая надбавка: вакансии, где навык требуется, платят на pct больше
   * (внутри той же профессии и грейда). Только если прошла поправку на
   * множественность (q ≤ 0,1) и встречается у ≥ 15 работодателей. Иначе null.
   */
  premium: PremiumJson | null
}
export interface PremiumJson {
  pct: number
  low: number
  high: number
  vacancies: number
  employers: number
}

/** Надбавки по всей выборке СНГ (все профессии разом, с поправкой на профессию и грейд). */
let POOLED: Map<string, PremiumJson> = new Map()

function slug(name: string): string {
  return name.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, '-').replace(/^-+|-+$/g, '')
}

async function buildProfessionJson(profession: string, confirmed: RawVacancy[], now: number, cacheOnly: boolean) {
  // Чистим навыки по словарю, затем режем зарплатные выбросы — ОДНОЙ точкой,
  // чтобы очищенный набор получили оба пути ниже: и computeProfession (медиана +
  // премии), и грейд-полосы. Вакансии без зарплаты фильтр сохраняет (нужны для
  // спроса). См. src/lib/filters/outliers.ts.
  const { kept: clean, dropped: salaryOutliers } = filterSalaryOutliers(catalogClean(confirmed, profession))
  if (salaryOutliers.length > 0) {
    console.log(`   ✂️  выбросы по зарплате убраны: ${salaryOutliers.length}`)
  }
  const res = computeProfession(clean, profession, { now }) // деньги + demandSampleSize

  const ageDays = (v: RawVacancy) => (v.postedAt ? (now - v.postedAt.getTime()) / 86_400_000 : Infinity)
  const demand = clean.filter((v) => ageDays(v) < DEMAND_WINDOW_DAYS)
  const salaried = demand.filter((v) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0)
  const moneyVacs = salaried.length > 0 ? pickMoneyWindow(salaried, now).vacancies : []

  // Медиана ₽ по грейдовым полосам — база рублёвой надбавки.
  const bandMedianRub: Partial<Record<GradeBand, number>> = {}
  for (const band of BANDS) {
    const inBand = moneyVacs.filter((v) => gradeBandOf(v) === band)
    const stats = computeMarketStats(inBand, 'cis')
    if (stats.sampleSize > 0) bandMedianRub[band] = usdToRub(stats.median)
  }

  // Значимые надбавки по полосам (навык → pct).
  const gradeRes = skillPremiumsByGrade(moneyVacs)
  const premium: Record<GradeBand, Map<string, number>> = { junior: new Map(), middle: new Map(), senior: new Map() }
  for (const band of BANDS) for (const p of gradeRes.bands[band].premiums) premium[band].set(p.skill.toLowerCase(), p.pct)

  // Навыки по словарю: популярность за окно спроса + надбавка по полосам.
  const ranked = rankCatalogSkills(demand, 9)
  const skills: SkillJson[] = await Promise.all(
    ranked.map(async (s) => {
      const cat = lookupSkill(s.name)! // имя из словаря — всегда находится

      // Реальные куски вакансий профессии, где навык встречается, — основа описаний.
      const snippets = demand.filter((v) => v.skills.includes(s.name)).map((v) => v.text).filter(Boolean)
      let desc: { basic: string; confident: string; expert: string }
      let provisional: boolean
      try {
        const d = await getLevelDescriptions(profession, s.name, snippets, { cacheOnly, now })
        if (d) {
          desc = { basic: d.basic, confident: d.confident, expert: d.expert }
          provisional = d.provisional
        } else {
          desc = cat.levels // запасной текст словаря (cacheOnly без готового описания)
          provisional = snippets.length < 5
        }
      } catch {
        desc = cat.levels
        provisional = snippets.length < 5
      }

      const mk = (level: 'basic' | 'confident' | 'expert', band: GradeBand): SkillLevelJson => {
        const pct = premium[band].get(s.name.toLowerCase())
        const base = bandMedianRub[band]
        const rub = typeof pct === 'number' && typeof base === 'number' ? round100(pct * base) : null
        return { name: LEVEL_LABEL[level], description: desc[level], salary_impact: rub }
      }
      return {
        id: slug(s.name),
        name: s.name,
        icon: cat.icon,
        frequency: Math.round(s.frequency * 1000) / 1000,
        provisional,
        levels: { basic: mk('basic', 'junior'), confident: mk('confident', 'middle'), expert: mk('expert', 'senior') },
        premium: POOLED.get(s.name.toLowerCase()) ?? null,
      }
    }),
  )

  const remoteBase = moneyVacs.length > 0 ? moneyVacs : demand
  const remoteShare = remoteBase.length > 0 ? remoteBase.filter((v) => v.location.remote).length / remoteBase.length : null

  const m = res.money
  const json = {
    profession,
    base_salary: m ? usdToRub(m.median) : 0,
    description: m
      ? `Медианная зарплата «${profession}» (рынок СНГ) по ${m.sampleSize} вакансиям с зарплатой`
      : `Данные по профессии «${profession}» ещё собираются`,
    regions: {
      russia: {
        name: 'Вся Россия / СНГ',
        median_salary: m ? usdToRub(m.median) : 0,
        p25_salary: m ? usdToRub(m.p25) : 0,
        p75_salary: m ? usdToRub(m.p75) : 0,
        vacancy_count: m ? m.sampleSize : 0,
        remote_share: remoteShare === null ? undefined : remoteShare,
        window_days: m ? m.windowDays : null,
        small_sample_note: m ? m.smallSampleNote : false,
        sufficient: m ? m.sufficient : false,
      },
    },
    skills,
    meta: {
      updated_at: new Date(now).toISOString(), // дата данных (с --as-of — та дата)
      total_vacancies: res.demandSampleSize,
      money_vacancies: m ? m.sampleSize : 0,
      data_source: 'Hirify (копилка)',
      demand_window_days: DEMAND_WINDOW_DAYS,
      fx_usd_rub: FX_USD_RUB,
      fx_date: FX_DATE,
      fx_source: FX_SOURCE,
      methodology: 'v4',
      classification: USE_RULES ? 'правила по названию вакансии (titleRules.ts)' : 'ИИ (classifyProfession.ts)',
    },
  }
  return { json, money: m, skillsCount: skills.length }
}

// ── main ──────────────────────────────────────────────────────────────────────

const USE_RULES = process.argv.includes('--rules')

/**
 * Теги, которые в СНГ обозначают отдельный рынок, а не навык. «Медиабаинг» —
 * это в основном арбитраж трафика (гемблинг, нутра) с другими деньгами:
 * 18.12.2026 он дал «+85 %», и это надбавка сегмента, а не умения. Не показываем.
 */
const SEGMENT_NOT_SKILL = new Set(['медиабаинг'])

async function main() {
  const onlyProf = arg('--prof')
  const dry = process.argv.includes('--dry')
  const cacheOnly = process.argv.includes('--cache-only') || USE_RULES // без ИИ — только кэш
  const targets = onlyProf ? [onlyProf] : PROFESSIONS

  console.log('\n=== Запись витрины (словарь навыков, методология v2) ===')
  console.log(`Профессии: ${targets.join(', ')}\n`)

  if (!isStoreConfigured()) {
    console.error('❌ Копилка недоступна (SUPABASE_*). Сначала npm run check-db.')
    process.exit(1)
  }
  if (!process.env.OPENAI_API_KEY && !cacheOnly && !USE_RULES) {
    console.error('❌ Нет OPENAI_API_KEY — нужен для классификации. Или гони с --cache-only.')
    process.exit(1)
  }
  if (cacheOnly) console.log('⚙️  --cache-only: классификация только из кэша, без новых запросов к OpenAI.\n')

  // --as-of ГГГГ-ММ-ДД: собрать витрину «на дату» — те же вакансии, что были в окне
  // на тот день. Нужно, чтобы сравнить исправленный расчёт с опубликованным честно,
  // на тех же данных, а не на сжавшейся свежей выборке.
  const asOfArg = arg('--as-of')
  const now = asOfArg ? new Date(asOfArg + 'T23:59:59Z').getTime() : Date.now()
  if (asOfArg) console.log(`⚙️  --as-of ${asOfArg}: окно считается от этой даты.\n`)
  const sinceDays = Math.ceil((Date.now() - now) / 86_400_000) + DEMAND_WINDOW_DAYS

  const fetched = await readVacancies({ market: 'cis', sinceDays, withSalaryOnly: false })
  const seen = (v: RawVacancy) => (v.postedAt ? v.postedAt.getTime() : now)
  const raw = fetched.filter((v) => seen(v) <= now && now - seen(v) < DEMAND_WINDOW_DAYS * 86_400_000)
  // В базе salary_usd записан по курсу Hirify — пересчитываем из исходной рублёвой вилки.
  const all = raw.map((v) => ({ ...v, salaryUsd: v.salaryUsd == null ? null : salaryUsdFor('cis', v.salary, v.salaryUsd) }))
  console.log(`① Прочитано из копилки (СНГ, ≤${DEMAND_WINDOW_DAYS} дн.): ${all.length}`)
  if (all.length === 0) {
    console.error('   Копилка пуста — сначала npm run collect.')
    process.exit(1)
  }

  const candidateMap = new Map<string, RawVacancy>()
  for (const profession of targets) {
    const { kept } = filterByRelevance(all.map((v) => ({ ...v, profession })))
    for (const v of kept) candidateMap.set(`${v.source}/${v.sourceId}`, v)
  }
  const candidates = [...candidateMap.values()]
  console.log(`② Кандидатов после сита релевантности: ${candidates.length}`)

  console.log(`③ Классификация ${candidates.length} кандидатов…`)
  const verdict = USE_RULES
    ? new Map(candidates.map((v) => [`${v.source}/${v.sourceId}`, professionByTitle(v.title)] as const))
    : await classifyAll(candidates, cacheOnly)
  if (USE_RULES) console.log('   (--rules: профессия по названию вакансии, без ИИ)')
  const byProfession = new Map<string, RawVacancy[]>()
  for (const v of candidates) {
    const p = verdict.get(`${v.source}/${v.sourceId}`)
    if (!p) continue
    if (!byProfession.has(p)) byProfession.set(p, [])
    byProfession.get(p)!.push(v)
  }

  // Надбавки навыков по всей выборке сразу: по одной профессии данных мало.
  const pooledInput: RawVacancy[] = []
  for (const [prof, vacs] of byProfession) {
    for (const v of filterSalaryOutliers(catalogClean(vacs, prof)).kept) {
      if (typeof v.salaryUsd === 'number' && v.salaryUsd > 0) pooledInput.push({ ...v, profession: prof })
    }
  }
  const pooled = skillPremiums(pooledInput, {
    useRegion: false,
    extraControls: [(v) => v.profession, (v) => gradeBandOf(v) ?? 'unknown'],
  })
  POOLED = new Map()
  if (pooled.ok) {
    for (const p of pooled.premiums.filter((x) => x.significant && !SEGMENT_NOT_SKILL.has(x.skill.toLowerCase()))) {
      POOLED.set(p.skill.toLowerCase(), {
        pct: Math.round(p.pct * 100) / 100,
        low: Math.round(p.pctLow * 100) / 100,
        high: Math.round(p.pctHigh * 100) / 100,
        vacancies: p.count,
        employers: p.employers,
      })
    }
  }
  console.log(`   Надбавки (вся выборка, ${pooledInput.length} вак.): подтверждено ${POOLED.size} из ${pooled.ok ? pooled.premiums.length : 0} навыков`)
  if (pooled.ok) for (const p of pooled.premiums.slice(0, 15)) console.log(`     ${p.skill.padEnd(28)} ${(p.pct * 100).toFixed(0).padStart(4)} %  t=${p.tStat.toFixed(1)}  q=${p.qValue.toFixed(2)}  работодателей ${p.employers}`)

  const dataDir = path.join(process.cwd(), 'src', 'data')
  console.log('\n④ Расчёт и запись витрины:')
  for (const profession of targets) {
    const confirmed = byProfession.get(profession) ?? []
    const { json, money, skillsCount } = await buildProfessionJson(profession, confirmed, now, cacheOnly)
    flushLevelDescriptionsCache()
    const file = PROFESSION_FILES[profession]
    if (!file) {
      console.log(`   ⚠️  ${profession}: нет имени файла — пропуск`)
      continue
    }
    if (!dry) fs.writeFileSync(path.join(dataDir, file), JSON.stringify(json, null, 2) + '\n', 'utf-8')
    const moneyLine = money
      ? `медиана ${usdToRub(money.median).toLocaleString('ru-RU')} ₽ по ${money.sampleSize} вак.${money.sufficient ? '' : ' — НЕдостаточно'}`
      : 'нет вакансий с зарплатой'
    console.log(`   ${dry ? '(dry) ' : '✓ '}${file.padEnd(22)} спрос ${String(json.meta.total_vacancies).padStart(4)} · навыков ${skillsCount} · ${moneyLine}`)
  }

  // Отчёт «на ревью»: частые теги, которых нет в словаре, — кандидаты на добавление.
  const top = [...unmapped.entries()].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 30)
  if (top.length) {
    console.log(`\n⚠️  НА РЕВЬЮ — частые теги вне словаря (добавить в catalog.ts или это шум):`)
    for (const [tag, c] of top) console.log(`   ${String(c).padStart(4)}×  ${tag}`)
  }

  console.log(`\nГотово.${dry ? ' (dry-run)' : ' Витрина обновлена.'} Запусти npm run verify.\n`)
}

main().catch((e) => {
  console.error('\n❌ Ошибка записи витрины:', e)
  process.exit(1)
})
