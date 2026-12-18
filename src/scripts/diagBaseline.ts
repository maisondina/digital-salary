/**
 * Проверка ПРИЧИНЫ «навыки не дают надбавку» и способа это починить.
 *
 * Гипотеза: надбавки выходят ~0, потому что БАЗА = медиана профессии, а медиана
 * уже включает людей С этими навыками. Навык, который есть у большинства, по
 * определению «уже в медиане» → его относительная надбавка ≈ 0.
 *
 * Починка: база = «стартовая» (низкий якорь, напр. p25), и КАЖДЫЙ навык тянет
 * зарплату вверх ОТ стартовой. Тогда вклад положителен почти у всех. Калибруем
 * так, чтобы «все навыки на эксперте» давали верх рынка (p90) — аддитивно,
 * прозрачно (₽ складываются), ограничено сверху по построению.
 *
 * Запуск: npx tsx src/scripts/diagBaseline.ts
 */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { filterSalaryOutliers } from '../lib/filters/outliers'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const FX = USD_RUB
const kr = (usd: number) => `${Math.round((usd * FX) / 1000)}k₽`
const sal = (v: RawVacancy) => v.salaryUsd as number
const hasSal = (v: RawVacancy) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0
const sortNum = (xs: number[]) => [...xs].sort((a, b) => a - b)
const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = sortNum(xs)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const quant = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = sortNum(xs)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}

async function classifyAll(vacs: RawVacancy[]): Promise<RawVacancy[]> {
  const out: RawVacancy[] = []
  for (const v of vacs) {
    const r = await classifyProfession(
      { cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null },
      { cacheOnly: true },
    )
    if (!r.profession) continue
    out.push({ ...v, profession: r.profession, skills: [...new Set(v.skills.map((s) => lookupSkill(s)?.name).filter(Boolean) as string[])] })
  }
  return out
}

async function main() {
  console.log('Читаю CIS 180д…')
  const raw = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const all = await classifyAll(raw)
  const byProf = new Map<string, RawVacancy[]>()
  for (const v of all) (byProf.get(v.profession) ?? byProf.set(v.profession, []).get(v.profession)!).push(v)

  for (const prof of ['SMM-специалист', 'SEO-специалист', 'Копирайтер']) {
    const demand = byProf.get(prof)
    if (!demand) continue
    const salaried = filterSalaryOutliers(demand.filter(hasSal)).kept
    if (salaried.length < 10) continue
    const xs = salaried.map(sal)
    const p10 = quant(xs, 0.1), p25 = quant(xs, 0.25), med = median(xs), p75 = quant(xs, 0.75), p90 = quant(xs, 0.9)

    console.log(`\n══════ ${prof} (n=${salaried.length}) ══════`)
    console.log(`перцентили: p10 ${kr(p10)} · p25 ${kr(p25)} · медиана ${kr(med)} · p75 ${kr(p75)} · p90 ${kr(p90)}`)

    // топ навыков по частоте
    const cnt = new Map<string, number>()
    for (const v of demand) for (const s of new Set(v.skills)) cnt.set(s, (cnt.get(s) ?? 0) + 1)
    const top = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 9).map((t) => t[0])

    // СТАРАЯ логика: надбавка относительно МЕДИАНЫ (почему ~0)
    console.log('\n  СТАРОЕ (надбавка от медианы): ')
    for (const s of top) {
      const withS = median(salaried.filter((v) => v.skills.includes(s)).map(sal))
      const pct = Math.round((withS / med - 1) * 100)
      process.stdout.write(`   ${s}: ${pct >= 0 ? '+' : ''}${pct}%`)
    }

    // НОВОЕ: база = p25, вклад навыка = (медиана_с_навыком − база), нормируем так,
    // чтобы сумма ВСЕХ навыков-эксперт = (p90 − база). Каждый навык положителен.
    const base = p25
    const top_anchor = p90
    const raw_i = top.map((s) => {
      const withS = median(salaried.filter((v) => v.skills.includes(s)).map(sal))
      return Math.max(1, withS - base) // минимум 1, чтобы не было нулей
    })
    const sumRaw = raw_i.reduce((a, b) => a + b, 0)
    const scale = (top_anchor - base) / sumRaw
    console.log(`\n\n  НОВОЕ (база=p25=${kr(base)}, верх=p90=${kr(top_anchor)}, каждый навык ОТ базы):`)
    top.forEach((s, i) => {
      const val = raw_i[i] * scale // вклад навыка на ЭКСПЕРТЕ, USD
      console.log(`   ${s}: +${kr(val)} (эксперт)`)
    })
    // worked example: 2 навыка на эксперте
    const ex = [0, 1]
    const exTotal = base + ex.reduce((a, i) => a + raw_i[i] * scale, 0)
    console.log(`   Пример: база ${kr(base)} + ${top[0]} + ${top[1]} (оба эксперт) = ${kr(exTotal)}  (всё аддитивно, в ₽)`)
    console.log(`   Все 9 на эксперте = верх рынка ${kr(top_anchor)} (по построению, не уедет выше).`)
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
