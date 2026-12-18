/**
 * Демонстрация РЕАБИЛИТИРОВАННОЙ первой схемы (база навыка × множитель уровня),
 * но с двумя данными-обоснованиями вместо «с потолка»:
 *   1) база навыка = устойчивая нормированная премия (computeSkillAvgPremiums),
 *      а не разность медиан (которая завышала);
 *   2) множители уровней = РЕАЛЬНАЯ грейд-лестница профессии (jun/mid/sen медианы),
 *      а не выдуманные 0.3/0.6/1.0.
 * Временный скрипт. Запуск: npx tsx src/scripts/diagRehab.ts
 */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { gradeBandOf } from '../lib/calc/gradeBands'
import { computeSkillAvgPremiums, combinePremiums } from '../lib/calc/skillPremiumAvg'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const FX = USD_RUB
const k = (usd: number) => `${Math.round((usd * FX) / 1000)}k₽`
const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const hasSal = (v: RawVacancy) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0
const sal = (v: RawVacancy) => v.salaryUsd as number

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

// Грейд-лестница: медианы по полосам и множители (senior = 1.0).
function gradeLadder(vs: RawVacancy[]) {
  const band: Record<string, number[]> = { junior: [], middle: [], senior: [] }
  for (const v of vs) {
    const b = gradeBandOf(v)
    if (b) band[b].push(sal(v))
  }
  const med = {
    junior: median(band.junior),
    middle: median(band.middle),
    senior: median(band.senior),
  }
  const n = { junior: band.junior.length, middle: band.middle.length, senior: band.senior.length }
  // множители: доля относительно senior; если полоса пустая/крошечная — запасные 0.5/0.75/1.0
  let mult = { basic: 0.5, confident: 0.75, expert: 1 }
  if (med.senior > 0 && n.junior >= 8 && n.middle >= 8 && n.senior >= 8) {
    mult = {
      basic: +(med.junior / med.senior).toFixed(2),
      confident: +(med.middle / med.senior).toFixed(2),
      expert: 1,
    }
  }
  return { med, n, mult, calibrated: med.senior > 0 && n.junior >= 8 && n.middle >= 8 && n.senior >= 8 }
}

async function main() {
  console.log('Загружаю копилку (CIS 180д)…')
  const cisRaw = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const cis = await classifyAll(cisRaw)
  const salAll = cis.filter(hasSal)
  console.log(`CIS классифицировано ${cis.length}, зарплатных ${salAll.length}`)

  // Устойчивые премии навыков — по объединённой нормированной выборке (как в skillPremiumAvg).
  const prem = computeSkillAvgPremiums(salAll)

  const byProf = new Map<string, RawVacancy[]>()
  for (const v of salAll) {
    if (!byProf.has(v.profession)) byProf.set(v.profession, [])
    byProf.get(v.profession)!.push(v)
  }

  const LEVEL_RU = { basic: 'базовый', confident: 'уверенный', expert: 'эксперт' } as const

  for (const prof of ['SMM-специалист', 'SEO-специалист', 'Таргетолог', 'Копирайтер']) {
    const vs = byProf.get(prof)
    if (!vs) continue
    const base = median(vs.map(sal))
    const lad = gradeLadder(vs)
    console.log(`\n══════ ${prof} ══════`)
    console.log(`База (медиана профессии): ${k(base)} · зарплатных ${vs.length}`)
    console.log(
      `Грейд-лестница: jun ${k(lad.med.junior)}(n${lad.n.junior}) / mid ${k(lad.med.middle)}(n${lad.n.middle}) / sen ${k(lad.med.senior)}(n${lad.n.senior})`,
    )
    console.log(
      `→ множители уровней: базовый ${lad.mult.basic} / уверенный ${lad.mult.confident} / эксперт ${lad.mult.expert}` +
        `  ${lad.calibrated ? '(по реальным данным)' : '(запасные — мало данных по грейдам)'}  [старые были 0.3/0.6/1.0]`,
    )
    // премии навыков этой профессии (берём те, что прошли порог в общем расчёте)
    const profSkills = new Map<string, number>()
    for (const v of vs) for (const s of v.skills) profSkills.set(s, (profSkills.get(s) ?? 0) + 1)
    const shown = [...profSkills.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => [name, prem.get(name)?.pct] as const)
      .filter((x) => x[1] !== undefined)
      .slice(0, 6)
    console.log('Премии навыков (устойчивые, в среднем по рынку):')
    for (const [name, pct] of shown) console.log(`   ${name}: +${Math.round((pct as number) * 100)}%`)

    // ── Рабочие примеры: считаем ИТОГ как делала бы реабилитированная схема ──
    function compute(chosen: Array<[string, keyof typeof LEVEL_RU]>): { total: number; lines: string[] } {
      const lines: string[] = []
      const contribs: number[] = []
      for (const [name, lvl] of chosen) {
        const p = prem.get(name)?.pct
        if (p === undefined) {
          lines.push(`   ${name} (${LEVEL_RU[lvl]}): премия не выделяется на данных → 0`)
          continue
        }
        const m = lad.mult[lvl]
        const eff = p * m // премия × множитель уровня
        contribs.push(eff)
        lines.push(`   ${name} (${LEVEL_RU[lvl]}): +${Math.round(p * 100)}% × ${m} = +${Math.round(eff * 100)}%`)
      }
      const combined = combinePremiums(contribs) // убывающая отдача + потолок
      const total = Math.round((base * (1 + combined)) / 100) * 100
      lines.push(`   суммарно (с убывающей отдачей, потолок): +${Math.round(combined * 100)}%  →  ИТОГ ≈ ${k(total)}`)
      return { total, lines }
    }

    const top = shown.map((s) => s[0] as string)
    if (top.length >= 2) {
      console.log(`Пример 1 — ${top[0]} (эксперт) + ${top[1]} (уверенный):`)
      for (const l of compute([[top[0], 'expert'], [top[1], 'confident']]).lines) console.log(l)
    }
    if (top.length >= 3) {
      console.log(`Пример 2 — ${top[0]} (базовый) + ${top[1]} (базовый) + ${top[2]} (эксперт):`)
      for (const l of compute([[top[0], 'basic'], [top[1], 'basic'], [top[2], 'expert']]).lines) console.log(l)
    }
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
