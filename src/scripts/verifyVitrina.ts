/**
 * АВТОПРОВЕРКА ВИТРИНЫ — запускать перед тем, как сказать «готово».
 * Падает с ненулевым кодом, если витрина содержит то, что показывать нельзя.
 * Ошибки ловит код, а не Дина глазами. См. SKILLS.md, DECISIONS.md.
 *
 * Запуск: npm run verify
 */

import * as fs from 'fs'
import * as path from 'path'
import { catalogNames } from '../lib/skills/catalog'

const FILES = [
  'copywriter.json', 'editor.json', 'ux-editor.json', 'content-marketer.json',
  'technical-writer.json', 'smm.json', 'targetolog.json', 'seo.json',
]

/** Подозрительные куски в описаниях: бренды/инструменты не из словаря, нереалистичное. */
const BANNED_SUBSTRINGS = [
  // Бренды/инструменты не к месту и нереалистичные формулировки.
  'grammarly', 'зарубежн', 'носител', 'ielts', 'toefl', 'c1', 'c2', 'b2',
  'photoshop', 'премьер', 'premiere', 'after effects',
  // Размытая субъективщина и канцелярит — Дина прямо просила убрать.
  'доносить мысль', 'доношу мысль', 'удерживать внимание', 'удерживаю внимание',
  'удерживают внимание', 'работаю со смыслами', 'работа со смыслами',
  'задаю стандарты', 'задаю тон', 'на высоком уровне', 'качественно выполняю',
]

const names = catalogNames()
/** Навык → описание базового уровня → в каких файлах встретилось (проверка «по профессии»). */
const basicBySkill = new Map<string, Map<string, string[]>>()
let errors = 0
let warnings = 0
let sufficientCount = 0
let totalVacancies = 0

/** Та же витрина в последнем коммите — чтобы поймать резкое сжатие выборки. */
function baseline(file: string): { vacancy_count: number } | null {
  try {
    const { execSync } = require('child_process') as typeof import('child_process')
    const txt = execSync(`git show HEAD:src/data/${file}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const r = JSON.parse(txt)?.regions?.russia
    return r ? { vacancy_count: Number(r.vacancy_count) || 0 } : null
  } catch {
    return null
  }
}
const err = (f: string, m: string) => { console.error(`  ❌ ${f}: ${m}`); errors++ }
const warn = (f: string, m: string) => { console.warn(`  ⚠️  ${f}: ${m}`); warnings++ }

function checkFile(file: string) {
  const p = path.join(process.cwd(), 'src', 'data', file)
  if (!fs.existsSync(p)) { warn(file, 'файла нет (профессия ещё не собрана)'); return }
  let d: any
  try { d = JSON.parse(fs.readFileSync(p, 'utf8')) } catch (e) { err(file, 'битый JSON: ' + (e as Error).message); return }

  const ru = d?.regions?.russia
  if (!ru) { err(file, 'нет regions.russia'); return }
  if (ru.sufficient) sufficientCount++
  totalVacancies += Number(ru.vacancy_count) || 0
  const prev = baseline(file)
  if (prev && prev.vacancy_count >= 20 && (Number(ru.vacancy_count) || 0) < prev.vacancy_count * 0.5) {
    err(file, `вакансий стало ${ru.vacancy_count} против ${prev.vacancy_count} в git HEAD — выборка сжалась больше чем вдвое (классификация? окно?)`)
  }

  // 1. Числа.
  if (ru.sufficient) {
    if (!(ru.median_salary > 0)) err(file, 'sufficient=true, но медиана не > 0')
    if (!(ru.p25_salary <= ru.median_salary && ru.median_salary <= ru.p75_salary))
      err(file, `нарушен порядок p25≤медиана≤p75: ${ru.p25_salary}/${ru.median_salary}/${ru.p75_salary}`)
    if (!(ru.vacancy_count >= 5)) err(file, `sufficient=true, но вакансий < 5 (${ru.vacancy_count})`)
  }
  if (ru.remote_share !== undefined && !(ru.remote_share >= 0 && ru.remote_share <= 1))
    err(file, `remote_share вне [0..1]: ${ru.remote_share}`)

  // 2. Навыки.
  const skills = Array.isArray(d.skills) ? d.skills : []
  const seen = new Set<string>()
  const allDescs: string[] = []
  for (const s of skills) {
    // 2.1 имя — только из словаря.
    if (!names.has(s.name)) err(file, `навык не из словаря: «${s.name}»`)
    // 2.2 нет дублей в пределах профессии.
    if (seen.has(s.name)) err(file, `дубль навыка: «${s.name}»`)
    seen.add(s.name)
    // 2.3 частота в [0..1].
    if (!(s.frequency >= 0 && s.frequency <= 1)) err(file, `${s.name}: частота вне [0..1] (${s.frequency})`)
    // 2.4 описания уровней.
    const lv = s.levels || {}
    const trio = ['basic', 'confident', 'expert'].map((k) => lv[k]?.description ?? '')
    for (const [i, desc] of trio.entries()) {
      const level = ['basic', 'confident', 'expert'][i]
      if (!desc || desc.length < 10) err(file, `${s.name}/${level}: пустое/короткое описание`)
      if (desc.length > 160) warn(file, `${s.name}/${level}: описание длинновато (${desc.length})`)
      const low = desc.toLowerCase()
      for (const bad of BANNED_SUBSTRINGS)
        if (low.includes(bad)) err(file, `${s.name}/${level}: подозрительное в описании («${bad}»): ${desc}`)
      // Конкретные цифры/суммы/сроки в описании уровня — переобучение на одну
      // вакансию, не обобщение рынка (Дина: «не выдавать $1000/день»).
      if (/[$€₽]|\d{3,}|\b\d+\s*(k|к|тыс|млн|руб|год|года|лет|%)|\/\s*день/i.test(desc))
        err(file, `${s.name}/${level}: конкретная цифра/сумма в описании (нужно обобщённо): ${desc}`)
      // Английские слова-вкрапления (кроме названий площадок/инструментов).
      const allowLatin = new Set(['facebook', 'google', 'ads', 'instagram', 'meta', 'vk', 'tilda', 'figma', 'canva', 'seo', 'smm', 'ai', 'telegram', 'tiktok', 'youtube', 'reels', 'stories', 'email', 'crm', 'api', 'html', 'css', 'gost', 'ux', 'ui', 'pr', 'adwords'])
      const latin = (low.match(/[a-z]{3,}/g) || []).filter((w: string) => !allowLatin.has(w))
      if (latin.length) err(file, `${s.name}/${level}: английские слова в описании (${latin.join(', ')}): ${desc}`)
      allDescs.push(desc)
    }
    // 2.5 три уровня различаются.
    if (new Set(trio).size < 3) err(file, `${s.name}: уровни описаны одинаково`)
    // запоминаем базовое описание для проверки «по профессии» (см. ниже).
    const basicDesc = lv.basic?.description ?? ''
    if (!basicBySkill.has(s.name)) basicBySkill.set(s.name, new Map())
    const bm = basicBySkill.get(s.name)!
    if (!bm.has(basicDesc)) bm.set(basicDesc, [])
    bm.get(basicDesc)!.push(file)
    // 2.6 salary_impact — число или null.
    for (const k of ['basic', 'confident', 'expert'])
      if (!(lv[k]?.salary_impact === null || typeof lv[k]?.salary_impact === 'number'))
        err(file, `${s.name}/${k}: salary_impact не число и не null`)
  }
  // 2.7 описания не шаблонные на весь файл (нет массового повтора одной фразы).
  const dup = allDescs.length - new Set(allDescs).size
  if (dup > 0) warn(file, `повторяющиеся описания между навыками: ${dup} шт. (возможно шаблон)`)

  console.log(`  ✓ ${file}: навыков ${skills.length}, ${ru.sufficient ? 'показ' : 'недостаточно данных'}`)
}

console.log('\n=== Автопроверка витрины ===')
for (const f of FILES) checkFile(f)

// 3. Один навык в разных профессиях должен быть описан по-разному (требование Дины).
for (const [name, bm] of basicBySkill) {
  for (const [, files] of bm) {
    if (files.length > 1) warn('по профессии', `«${name}»: одинаковое описание базового уровня в ${files.length} профессиях (${files.join(', ')}) — должно отличаться`)
  }
}

// Ошибка 18.12.2026: проверка пропускала витрину, где у всех восьми профессий ноль данных.
if (sufficientCount === 0) err('витрина', `ни у одной профессии нет достаточных данных (вакансий всего ${totalVacancies}) — пустой сайт`)

console.log(`\nИтог: ошибок ${errors}, предупреждений ${warnings}.`)
if (errors > 0) {
  console.error('❌ Витрина НЕ прошла проверку — чинить перед показом.\n')
  process.exit(1)
}
console.log('✅ Витрина прошла проверку.\n')
