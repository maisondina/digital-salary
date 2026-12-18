/**
 * Витрина МЕЖДУНАРОДНОГО рынка для английской версии (src/data/intl.json).
 *
 * Источники: Hirify (международные), Himalayas, карьерные страницы компаний
 * (Greenhouse, Lever, Ashby). Зарплата — годовая, USD (см. calc/salaryPoint.ts).
 * Профессия — по названию вакансии (titleRules.ts), без ИИ.
 *
 * Деньги считаем ТОЛЬКО по вакансиям в долларах: рынки в разных валютах
 * (США, Великобритания, ЕС) не смешиваем в одну медиану.
 * Надбавки навыков — по всей выборке сразу, с поправкой на профессию, грейд
 * и валюту; показываем только прошедшие поправку на множественность
 * (q ≤ 0,1) и встретившиеся у ≥ 15 работодателей (вакансия без работодателя
 * считается отдельным работодателем — это оговорено в методологии).
 *
 * Запуск: npx tsx src/scripts/buildIntl.ts [--dry]
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal()

import * as fs from 'fs'
import * as path from 'path'
import { readVacancies } from '../lib/db/vacancyStore'
import { professionByTitle } from '../lib/extractors/titleRules'
import { gradeBandOf } from '../lib/calc/gradeBands'
import { skillPremiums } from '../lib/calc/regression'
import type { RawVacancy } from '../lib/sources/types'

const WINDOW_DAYS = 180
const MIN_SAMPLE = 5 // как в русской версии; до 30 — пометка «мало данных»
const TOP_SKILLS = 9
const MIN_USD = 15_000
const MAX_USD = 600_000

export const PROF_EN: Record<string, { key: string; name: string }> = {
  'Копирайтер': { key: 'copywriter', name: 'Copywriter' },
  'Редактор': { key: 'editor', name: 'Editor' },
  'UX-редактор': { key: 'ux-writer', name: 'UX writer' },
  'Контент-маркетолог': { key: 'content-marketer', name: 'Content marketer' },
  'Технический писатель': { key: 'technical-writer', name: 'Technical writer' },
  'SMM-специалист': { key: 'smm', name: 'Social media manager' },
  'Таргетолог': { key: 'performance', name: 'Performance / paid ads' },
  'SEO-специалист': { key: 'seo', name: 'SEO specialist' },
}

/** Теги, которые не навыки: отрасли, формат, сама профессия, общие слова. */
const NOT_SKILLS = new Set([
  'marketing', 'digital marketing', 'remote', 'startup', 'b2b', 'b2c', 'b2b saas', 'saas', 'ecommerce', 'e commerce',
  'fintech', 'igaming', 'gambling', 'crypto', 'web3', 'healthcare', 'education', 'freelance', 'full time', 'part time',
  'content creator', 'copywriter', 'copywriting', 'content writer', 'editor', 'editing', 'seo specialist', 'social media manager',
  'social media specialist', 'digital marketing specialist', 'marketing manager', 'english', 'communication',
])

function round(n: number, step: number): number {
  return Math.round(n / step) * step
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const i = (sorted.length - 1) * p
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo)
}

/** Теги-названия должностей у Himalayas и ATS («seo manager», «content strategist») — не навыки. */
const ROLE_WORDS = /(manager|specialist|strategist|writer|editor|lead|director|coordinator|executive|creator|copywriter|marketer|associate|intern|head|officer|consultant|freelancer|engineer|developer|designer|jobs)$/

/** Самоназвание профессии — есть почти в каждой её вакансии и ничего не различает. */
export const SELF_TAGS: Record<string, string[]> = {
  'Копирайтер': ['copywriting', 'content writing', 'writing'],
  'Редактор': ['editing', 'editorial', 'content editing', 'copy editing'],
  'UX-редактор': ['ux writing', 'content design'],
  'Контент-маркетолог': ['content marketing'],
  'Технический писатель': ['technical writing', 'documentation', 'technical documentation'],
  'SMM-специалист': ['social media', 'social media marketing'],
  'Таргетолог': ['performance marketing', 'paid media'],
  'SEO-специалист': ['seo'],
}

function norm(t: string): string {
  return t.toLowerCase().split('-').join(' ').split('_').join(' ').replace(/\s+/g, ' ').trim()
}

function slugify(s: string): string {
  return s.replace(/[^a-z0-9]+/g, '-')
}

function inRange(v: RawVacancy): boolean {
  return typeof v.salaryUsd === 'number' && v.salaryUsd >= MIN_USD && v.salaryUsd <= MAX_USD
}

async function main() {
  const dry = process.argv.includes('--dry')
  const all = await readVacancies({ market: 'international', sinceDays: WINDOW_DAYS, withSalaryOnly: false })
  console.log(`Прочитано международных вакансий: ${all.length}`)

  const byProf = new Map<string, RawVacancy[]>()
  for (const v of all) {
    const p = professionByTitle(v.title)
    if (!p) continue
    const skills = [...new Set(v.skills.map(norm))].filter((s) => s && !NOT_SKILLS.has(s) && !ROLE_WORDS.test(s))
    if (!byProf.has(p)) byProf.set(p, [])
    byProf.get(p)!.push({ ...v, profession: p, skills })
  }

  // Надбавки — по всей выборке с зарплатой, валюта как поправка.
  const salaried = [...byProf.values()].flat().filter(inRange)
  const reg = skillPremiums(salaried, {
    useRegion: false,
    includeMin: 30,
    reportMin: 30,
    extraControls: [(v) => v.profession, (v) => gradeBandOf(v) ?? 'unknown', (v) => v.salary.currency || '?'],
  })
  const premium = new Map<string, { pct: number; low: number; high: number; vacancies: number; employers: number }>()
  if (reg.ok) {
    for (const p of reg.premiums.filter((x) => x.significant)) {
      premium.set(norm(p.skill), {
        pct: Math.round(p.pct * 100) / 100,
        low: Math.round(p.pctLow * 100) / 100,
        high: Math.round(p.pctHigh * 100) / 100,
        vacancies: p.count,
        employers: p.employers,
      })
    }
    console.log(`Надбавки: ${salaried.length} вакансий, проверено ${reg.premiums.length} навыков, подтверждено ${premium.size}`)
    const top = [...reg.premiums].sort((a, b) => a.qValue - b.qValue).slice(0, 20)
    for (const p of top) {
      const mark = p.significant ? '  ✓' : ''
      console.log(`  ${p.skill.padEnd(28)} ${(p.pct * 100).toFixed(0).padStart(4)} %  t=${p.tStat.toFixed(1)}  q=${p.qValue.toFixed(3)}  вак ${p.count}  раб ${p.employers}${mark}`)
    }
  } else {
    console.log(`Надбавки не посчитаны: ${reg.reason}`)
  }

  const professions: Record<string, unknown> = {}
  for (const [ru, { key, name }] of Object.entries(PROF_EN)) {
    const vacs = byProf.get(ru) ?? []
    const usd = vacs
      .filter((v) => (v.salary.currency || '').toUpperCase() === 'USD' && inRange(v))
      .map((v) => v.salaryUsd as number)
      .sort((a, b) => a - b)
    const counts = new Map<string, number>()
    const self = new Set(SELF_TAGS[ru] ?? [])
    for (const v of vacs) for (const s of v.skills) if (!self.has(s)) counts.set(s, (counts.get(s) ?? 0) + 1)
    const skills = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_SKILLS)
      .map(([s, c]) => ({
        id: slugify(s),
        name: s,
        frequency: Math.round((c / Math.max(1, vacs.length)) * 1000) / 1000,
        premium: premium.get(s) ?? null,
      }))
    const remote = vacs.length ? vacs.filter((v) => v.location.remote).length / vacs.length : null
    const enough = usd.length >= MIN_SAMPLE
    professions[key] = {
      name,
      vacancies: vacs.length,
      salary: enough
        ? {
            currency: 'USD',
            period: 'year',
            p25: round(quantile(usd, 0.25), 1000),
            median: round(quantile(usd, 0.5), 1000),
            p75: round(quantile(usd, 0.75), 1000),
            sample: usd.length,
          }
        : { currency: 'USD', period: 'year', sample: usd.length, insufficient: true },
      remote_share: remote === null ? null : Math.round(remote * 100) / 100,
      skills,
    }
    const money = enough ? ` · медиана $${round(quantile(usd, 0.5), 1000).toLocaleString('en-US')}` : ' · мало данных'
    console.log(`  ${name.padEnd(24)} вакансий ${String(vacs.length).padStart(5)} · с зарплатой в USD ${String(usd.length).padStart(4)}${money}`)
  }

  // Подтверждённые надбавки целиком — для блока «что платит больше / меньше».
  const verified = [...premium.entries()].map(([name, p]) => ({ name, ...p })).sort((a, b) => b.pct - a.pct)

  const json = {
    market: 'international',
    professions,
    verified_premiums: verified,
    meta: {
      updated_at: new Date().toISOString(),
      window_days: WINDOW_DAYS,
      sources: ['Hirify (international)', 'Himalayas', 'Greenhouse', 'Lever', 'Ashby'],
      classification: 'job title rules (titleRules.ts)',
      salary_note: 'Annual, USD postings only; midpoint of the posted range',
      premium_rule: 'Within profession, grade and currency; Benjamini-Hochberg q <= 0.1; at least 15 employers',
      methodology: 'v4',
    },
  }
  if (!dry) fs.writeFileSync(path.join(process.cwd(), 'src', 'data', 'intl.json'), JSON.stringify(json, null, 2) + '\n', 'utf-8')
  console.log(dry ? '(dry) intl.json не записан' : '✓ src/data/intl.json')
}

main().catch((e) => {
  console.error('❌', e)
  process.exit(1)
})
