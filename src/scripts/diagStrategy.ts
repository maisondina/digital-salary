/**
 * Диагностика стратегий «цены навыка» на РЕАЛЬНЫХ данных копилки.
 * Временный скрипт (как diagAvg). Запуск: npx tsx src/scripts/diagStrategy.ts
 *
 * Отвечает на вопросы Дины:
 *  1) Движок «когорты»: как быстро схлопывается выборка при добавлении навыков?
 *  2) Регрессия (коэффициенты): не недооценили ли? Ширина интервалов, значимость.
 *  3) Грейды: у скольких вакансий вообще распознаётся уровень?
 *  4) Гетерогенность: надбавка навыка СНГ↔межд. и профессия↔профессия.
 */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { skillPremiums } from '../lib/calc/regression'
import { gradeBandOf } from '../lib/calc/gradeBands'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const FX = USD_RUB // usd→rub только для читаемости вывода по СНГ
const PROFS = ['SMM-специалист', 'Таргетолог', 'Копирайтер', 'SEO-специалист']

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const quant = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}
const sal = (v: RawVacancy) => v.salaryUsd as number
const hasSal = (v: RawVacancy) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0

async function classifyAll(vacs: RawVacancy[]): Promise<RawVacancy[]> {
  const out: RawVacancy[] = []
  for (const v of vacs) {
    const r = await classifyProfession(
      { cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null },
      { cacheOnly: true },
    )
    if (!r.profession) continue
    const skills = [...new Set(v.skills.map((s) => lookupSkill(s)?.name).filter(Boolean) as string[])]
    out.push({ ...v, profession: r.profession, skills })
  }
  return out
}

function topSkills(vs: RawVacancy[], k: number): Array<[string, number]> {
  const c = new Map<string, number>()
  for (const v of vs) for (const s of v.skills) c.set(s, (c.get(s) ?? 0) + 1)
  return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, k)
}

// ── 1) ВОРОНКА КОГОРТ: добавляем навыки по очереди, смотрим как падает N ──
function cohortFunnel(prof: string, vs: RawVacancy[]) {
  const s = vs.filter(hasSal)
  const baseMed = median(s.map(sal))
  console.log(`\n### КОГОРТЫ — ${prof}: зарплатных ${s.length}, медиана базы ${Math.round((baseMed * FX) / 1000)}k₽`)
  const top = topSkills(s, 6).map((t) => t[0])
  // Жадная воронка: самый частый навык, потом +следующий и т.д. (типичный «сильный» профиль)
  let cur = s
  const chosen: string[] = []
  for (const skill of top) {
    const next = cur.filter((v) => v.skills.includes(skill))
    chosen.push(skill)
    const xs = next.map(sal)
    const m = median(xs)
    const flag = next.length < 15 ? '  ⚠️ мало' : next.length < 30 ? '  · небольшая' : ''
    console.log(
      `  + ${chosen.join(' + ')}  →  n=${next.length}  медиана ${Math.round((m * FX) / 1000)}k₽` +
        `  (p25–p75 ${Math.round((quant(xs, 0.25) * FX) / 1000)}–${Math.round((quant(xs, 0.75) * FX) / 1000)}k)${flag}`,
    )
    cur = next
    if (next.length < 6) {
      console.log(`     └ дальше когорта схлопнулась (<6), добавлять навыки нельзя`)
      break
    }
  }
  // Сколько ПАР навыков дают непоказательную когорту
  let pairs = 0,
    pairsSmall = 0
  for (let i = 0; i < top.length; i++)
    for (let j = i + 1; j < top.length; j++) {
      const n = s.filter((v) => v.skills.includes(top[i]) && v.skills.includes(top[j])).length
      pairs++
      if (n < 15) pairsSmall++
    }
  console.log(`  Пар из топ-6 навыков с когортой <15 вакансий: ${pairsSmall} из ${pairs}`)
}

// ── 2) РЕГРЕССИЯ: коэффициенты с доверительными интервалами ──
function regressionReport(prof: string, vs: RawVacancy[]) {
  const s = vs.filter(hasSal)
  const res = skillPremiums(s, { extraControls: [(v) => gradeBandOf(v)] })
  console.log(`\n### РЕГРЕССИЯ — ${prof}: n=${res.n}, факторов k=${res.k}, сошлась=${res.ok}`)
  if (!res.ok) {
    console.log(`  не сошлась: ${res.reason}`)
    return
  }
  const sig = res.premiums.filter((p) => p.significant).length
  console.log(`  значимых навыков (интервал не через 0 и n≥5): ${sig} из ${res.premiums.length}`)
  for (const p of res.premiums.slice(0, 8)) {
    const pc = (x: number) => `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`
    console.log(
      `  ${p.significant ? '✓' : '·'} ${p.skill} (n=${p.count}): ${pc(p.pct)}  интервал [${pc(p.pctLow)}…${pc(p.pctHigh)}]  ширина ${Math.round((p.pctHigh - p.pctLow) * 100)} п.п.`,
    )
  }
}

// ── 3) ГРЕЙДЫ: покрытие ──
function gradeCoverage(prof: string, vs: RawVacancy[]) {
  const s = vs.filter(hasSal)
  let known = 0
  const byBand: Record<string, number> = {}
  for (const v of s) {
    const b = gradeBandOf(v)
    if (b) {
      known++
      byBand[b] = (byBand[b] ?? 0) + 1
    }
  }
  const pct = s.length ? Math.round((known / s.length) * 100) : 0
  console.log(
    `  ${prof}: грейд распознан у ${known}/${s.length} (${pct}%) — ` +
      `jun ${byBand.junior ?? 0} / mid ${byBand.middle ?? 0} / sen ${byBand.senior ?? 0}`,
  )
}

// ── 4) ГЕТЕРОГЕННОСТЬ: rel-надбавка навыка по рынкам и по профессиям ──
// rel = зарплата / медиана(профессия+рынок); надбавка = медиана(rel с навыком) − 1
function relMap(vs: RawVacancy[]): Map<RawVacancy, number> {
  const s = vs.filter(hasSal)
  const gv = new Map<string, number[]>()
  const key = (v: RawVacancy) => `${v.profession}__${v.market ?? 'cis'}`
  for (const v of s) {
    if (!gv.has(key(v))) gv.set(key(v), [])
    gv.get(key(v))!.push(sal(v))
  }
  const gm = new Map<string, number>()
  for (const [k, xs] of gv) gm.set(k, median(xs))
  const rel = new Map<RawVacancy, number>()
  for (const v of s) {
    const b = gm.get(key(v)) ?? 0
    if (b > 0) rel.set(v, sal(v) / b)
  }
  return rel
}
function skillPremByGroup(vs: RawVacancy[], rel: Map<RawVacancy, number>, group: (v: RawVacancy) => string, minN = 12) {
  // group → skill → rels[]
  const m = new Map<string, Map<string, number[]>>()
  for (const v of vs) {
    const r = rel.get(v)
    if (r === undefined) continue
    const g = group(v)
    if (!m.has(g)) m.set(g, new Map())
    const sm = m.get(g)!
    for (const s of new Set(v.skills)) {
      if (!sm.has(s)) sm.set(s, [])
      sm.get(s)!.push(r)
    }
  }
  return m
}

async function main() {
  console.log('Загружаю копилку (CIS 180д)…')
  const cisRaw = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const cis = await classifyAll(cisRaw)
  console.log(`CIS: загружено ${cisRaw.length}, классифицировано ${cis.length}`)

  const byProf = new Map<string, RawVacancy[]>()
  for (const v of cis) {
    if (!byProf.has(v.profession)) byProf.set(v.profession, [])
    byProf.get(v.profession)!.push(v)
  }

  console.log('\n========== 1. ВОРОНКА КОГОРТ (Движок 1) ==========')
  for (const p of PROFS) if (byProf.get(p)) cohortFunnel(p, byProf.get(p)!)

  console.log('\n========== 2. РЕГРЕССИЯ С ИНТЕРВАЛАМИ (коэффициенты) ==========')
  for (const p of PROFS) if (byProf.get(p)) regressionReport(p, byProf.get(p)!)
  // объединённая регрессия по всем профессиям (профессия+грейд как поправки)
  const allCisSal = cis.filter(hasSal)
  const pooled = skillPremiums(allCisSal, {
    extraControls: [(v) => v.profession, (v) => gradeBandOf(v)],
  })
  console.log(`\n### РЕГРЕССИЯ объединённая (все профессии CIS): n=${pooled.n}, k=${pooled.k}`)
  if (pooled.ok) {
    const sig = pooled.premiums.filter((p) => p.significant).length
    console.log(`  значимых: ${sig} из ${pooled.premiums.length}`)
    for (const p of pooled.premiums.slice(0, 12)) {
      const pc = (x: number) => `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`
      console.log(
        `  ${p.significant ? '✓' : '·'} ${p.skill} (n=${p.count}): ${pc(p.pct)} [${pc(p.pctLow)}…${pc(p.pctHigh)}] ширина ${Math.round((p.pctHigh - p.pctLow) * 100)}п.п.`,
      )
    }
  }

  console.log('\n========== 3. ПОКРЫТИЕ ГРЕЙДОВ (Движок 2) ==========')
  for (const p of PROFS) if (byProf.get(p)) gradeCoverage(p, byProf.get(p)!)

  console.log('\n========== 4а. НАДБАВКА НАВЫКА: профессия ↔ профессия (CIS) ==========')
  const relCis = relMap(cis)
  const byProfSkill = skillPremByGroup(cis, relCis, (v) => v.profession)
  // навыки, встречающиеся в ≥3 профессиях с n≥12 — смотрим разброс
  const skillAcross = new Map<string, Array<[string, number, number]>>() // skill → [prof, pct, n]
  for (const [prof, sm] of byProfSkill)
    for (const [skill, rels] of sm) {
      if (rels.length < 12) continue
      if (!skillAcross.has(skill)) skillAcross.set(skill, [])
      skillAcross.get(skill)!.push([prof, Math.round((median(rels) - 1) * 100), rels.length])
    }
  for (const [skill, arr] of skillAcross) {
    if (arr.length < 2) continue
    const pcts = arr.map((a) => a[1])
    const spread = Math.max(...pcts) - Math.min(...pcts)
    console.log(
      `  ${skill}: ` + arr.map((a) => `${a[0].split('-')[0]} ${a[1] >= 0 ? '+' : ''}${a[1]}%(n${a[2]})`).join('  |  ') + `   разброс ${spread} п.п.`,
    )
  }

  console.log('\n========== 4б. НАДБАВКА НАВЫКА: СНГ ↔ международный ==========')
  console.log('Загружаю международные (intl 180д)…')
  const intlRaw = await readVacancies({ market: 'international', sinceDays: 180, withSalaryOnly: false })
  const intl = await classifyAll(intlRaw)
  console.log(`intl: загружено ${intlRaw.length}, классифицировано ${intl.length}`)
  const both = [...cis, ...intl]
  const relBoth = relMap(both)
  const byMarketSkill = skillPremByGroup(both, relBoth, (v) => v.market ?? 'cis')
  const cisSk = byMarketSkill.get('cis') ?? new Map()
  const intlSk = byMarketSkill.get('international') ?? new Map()
  const names = new Set([...cisSk.keys(), ...intlSk.keys()])
  for (const s of names) {
    const c = cisSk.get(s) ?? []
    const i = intlSk.get(s) ?? []
    if (c.length < 12 || i.length < 12) continue
    const cp = Math.round((median(c) - 1) * 100)
    const ip = Math.round((median(i) - 1) * 100)
    console.log(`  ${s}: СНГ ${cp >= 0 ? '+' : ''}${cp}%(n${c.length})  ·  межд ${ip >= 0 ? '+' : ''}${ip}%(n${i.length})  разница ${Math.abs(cp - ip)} п.п.`)
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
