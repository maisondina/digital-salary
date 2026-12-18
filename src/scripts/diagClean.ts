/**
 * Сколько даёт «фильтровать вернее»: убрать выбросы по зарплате на расчётном
 * слое (сейчас buildVitrina их НЕ режет). Правило: абсолютные границы рынка +
 * 3 сигмы по логарифму зарплаты (зарплаты лог-нормальные). Временный скрипт.
 */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import { readVacancies } from '../lib/db/vacancyStore'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const FX = USD_RUB
const k = (u: number) => `${Math.round((u * FX) / 1000)}k₽`
const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const sal = (v: RawVacancy) => v.salaryUsd as number
const hasSal = (v: RawVacancy) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0

// Абсолютные границы рынка СНГ (USD/мес): ниже — «за еду»/ошибка, выше — годовая/мусор.
const ABS_MIN = 100
const ABS_MAX = 12000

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

function cleanOutliers(vs: RawVacancy[]): { kept: RawVacancy[]; dropped: RawVacancy[] } {
  const s = vs.filter(hasSal)
  // 1) абсолютные границы
  const inAbs = s.filter((v) => sal(v) >= ABS_MIN && sal(v) <= ABS_MAX)
  const outAbs = s.filter((v) => sal(v) < ABS_MIN || sal(v) > ABS_MAX)
  // 2) 3σ по логарифму
  const logs = inAbs.map((v) => Math.log(sal(v)))
  const mean = logs.reduce((a, b) => a + b, 0) / (logs.length || 1)
  const sd = Math.sqrt(logs.reduce((a, b) => a + (b - mean) ** 2, 0) / (logs.length || 1))
  const kept = inAbs.filter((v) => Math.abs(Math.log(sal(v)) - mean) <= 3 * sd)
  const out3sd = inAbs.filter((v) => Math.abs(Math.log(sal(v)) - mean) > 3 * sd)
  return { kept, dropped: [...outAbs, ...out3sd] }
}

async function main() {
  console.log('Читаю CIS 180д…')
  const raw = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const cis = await classifyAll(raw)
  const byProf = new Map<string, RawVacancy[]>()
  for (const v of cis.filter(hasSal)) {
    if (!byProf.has(v.profession)) byProf.set(v.profession, [])
    byProf.get(v.profession)!.push(v)
  }
  for (const prof of ['SMM-специалист', 'SEO-специалист', 'Таргетолог', 'Копирайтер', 'Редактор']) {
    const vs = byProf.get(prof)
    if (!vs) continue
    const before = median(vs.map(sal))
    const { kept, dropped } = cleanOutliers(vs)
    const after = median(kept.map(sal))
    const exMax = Math.max(...vs.map(sal))
    console.log(
      `\n${prof}: было ${vs.length} (медиана ${k(before)}, макс ${k(exMax)})  →  после чистки ${kept.length} (медиана ${k(after)}), убрано ${dropped.length}`,
    )
    if (dropped.length) {
      const ds = dropped.map(sal).sort((a, b) => b - a).slice(0, 5)
      console.log('   убраны как выбросы: ' + ds.map((x) => k(x)).join(', '))
    }
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
