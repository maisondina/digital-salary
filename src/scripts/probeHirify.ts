/**
 * Проверка доступа к Hirify API на живых данных.
 *
 * Что делает (ничего не пишет в проект, только читает и печатает):
 *   1. Проверяет, что ключ HIRIFY_API_KEY подхватился из .env.local.
 *   2. Дёргает /partner/vacancies по нашей нише, СНГ-рынок — показывает,
 *      в каком виде реально приходят поля (зарплата, период, грейд, навыки).
 *   3. Дёргает /salary-stats/by-filter — готовые медианы Hirify для сверки.
 *
 * Ключ в логах маскируется (видно только длину и хвост), чтобы не утёк в консоль.
 *
 * Запуск:
 *   npm run probe-hirify
 *   npm run probe-hirify -- marketing,content_creation
 */

import { loadEnvLocal } from '../lib/env'

loadEnvLocal()

import { hirifySource } from '../lib/sources/hirify'
import { filterByRelevance } from '../lib/filters/relevance'
import { classifyProfession, flushClassifierCache } from '../lib/extractors/classifyProfession'
import type { ClassificationResult } from '../lib/extractors/classifyProfession'
import { computeMarketStats, MIN_MARKET_SAMPLE, SMALL_SAMPLE_NOTE_BELOW } from '../lib/calc/marketStats'
import { skillPremiumsByGrade, BAND_ORDER, normalizeGrade, gradeBandOf } from '../lib/calc/gradeBands'
import { rankSkills, cleanVacancySkills, uniqueSkillKeys } from '../lib/calc/skillRanking'
import type { SkillOverride } from '../lib/calc/skillRanking'
import { buildSkillOverride, flushSkillNormalizerCache, skillNormalizerCacheSize } from '../lib/extractors/normalizeSkillsLLM'
import {
  extractSkillLevel,
  summarizeSkillLevel,
  summarizeRequirementStrength,
  flushSkillLevelCache,
  type SkillLevel,
} from '../lib/extractors/extractSkillLevel'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const BASE = process.env.HIRIFY_API_BASE_URL || 'https://api.hirify.me/api'
const KEY = process.env.HIRIFY_API_KEY || ''

// СНГ-рынок: эти источники Hirify отдаёт в долларах ЗА МЕСЯЦ (см. METHODOLOGY.md).
const CIS_SOURCES = 'telegram,hirify,hirify_recruiter'

function mask(k: string): string {
  if (!k) return '(пусто)'
  if (k.length < 12) return `(${k.length} симв., слишком короткий?)`
  return `${k.slice(0, 7)}…${k.slice(-4)} (${k.length} симв.)`
}

async function getJson(url: string, withKey: boolean): Promise<any> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (withKey) headers['X-API-Key'] = KEY
  const res = await fetch(url, { headers })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}\n${text.slice(0, 500)}`)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`Ответ не JSON (первые 500 символов):\n${text.slice(0, 500)}`)
  }
}

/**
 * Разбор аргументов. Важно: значения флагов (`--prof Копирайтер`) НЕ должны
 * попасть в позиционный аргумент specs — иначе «Копирайтер» уедет в фильтр
 * специализаций, и ① вернёт 0 вакансий. Поэтому идём по списку и съедаем
 * флаг вместе с его значением.
 */
function parseProbeArgs(): { specs: string; pages: number; prof: string; full: boolean } {
  const argv = process.argv.slice(2)
  let specs: string | null = null
  let pages = 8
  let prof = 'Копирайтер'
  let full = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--pages') {
      pages = parseInt(argv[++i] || '8', 10)
    } else if (a === '--prof') {
      prof = argv[++i] || prof
    } else if (a === '--full') {
      // Полное покрытие: тянем все страницы профессии и классифицируем всё.
      // Дороже по ИИ (но кэшируется), зато популярность/медиана/уровни честные.
      full = true
    } else if (!a.startsWith('--') && specs === null) {
      specs = a
    }
  }
  return { specs: specs ?? 'marketing,content_creation', pages, prof, full }
}

async function main() {
  const args = parseProbeArgs()
  const { specs, prof, full } = args
  // При --full тянем все страницы профессии (999 → коннектор сам стоп на last_page).
  const pages = full ? 999 : args.pages

  console.log('\n=== Проверка доступа к Hirify API ===\n')
  console.log(`Base URL: ${BASE}`)
  console.log(`Ключ:     ${mask(KEY)}`)
  if (!KEY) {
    console.log('\n❌ HIRIFY_API_KEY пуст. Проверь .env.local (npm run check-env).')
    process.exit(0)
  }
  console.log(`Ниша:     specializations=${specs}, рынок=СНГ (sources=${CIS_SOURCES})\n`)

  // --- 1. Сырые вакансии ---
  const vacUrl = `${BASE}/partner/vacancies?specializations=${encodeURIComponent(specs)}&sources=${encodeURIComponent(CIS_SOURCES)}&period=month`
  console.log('① /partner/vacancies (сырьё) …')
  let vac: any
  try {
    vac = await getJson(vacUrl, true)
  } catch (e: any) {
    console.log(`\n❌ Не удалось получить вакансии:\n${e.message}\n`)
    console.log('Если HTTP 401/403 — ключ не принят. Если иное — пришли мне текст ошибки.')
    process.exit(1)
  }

  console.log(`   ✅ Ответ получен.`)
  console.log(`   total=${vac.total ?? '?'}, страниц=${vac.last_page ?? '?'}, на этой странице=${vac.data?.length ?? 0}`)

  const rows: any[] = Array.isArray(vac.data) ? vac.data : []
  console.log('\n   --- Первые 5 вакансий (реальные поля) ---')
  for (const v of rows.slice(0, 5)) {
    console.log('   ' + '─'.repeat(76))
    console.log(`   ${v.title ?? '—'}  [${v.company_title ?? '—'}]`)
    const s = v.salary
    if (s) {
      console.log(`   salary: currency=${s.currency}, min=${s.min}, max=${s.max}, salary_in_usd=${s.salary_in_usd}`)
    } else {
      console.log(`   salary: null (отбрасываем по методологии)`)
    }
    console.log(`   grades: ${JSON.stringify(v.grades)}`)
    console.log(`   regions: ${JSON.stringify(v.regions)}`)
    console.log(`   specializations: ${JSON.stringify(v.specializations)}`)
    const tags = Array.isArray(v.tags) ? v.tags.map((t: any) => t.name) : v.tags
    console.log(`   tags: ${JSON.stringify(tags)}`)
    console.log(`   work_format=${v.work_format}, work_type=${v.work_type}, updated_at=${v.updated_at}`)
  }
  console.log('   ' + '─'.repeat(76))

  // Сводка по заполненности зарплаты — насколько данные пригодны для медианы
  const withSalary = rows.filter((v) => v.salary && v.salary.salary_in_usd).length
  const withGrade = rows.filter((v) => Array.isArray(v.grades) && v.grades.length).length
  console.log(`\n   На странице: с зарплатой ${withSalary}/${rows.length}, с грейдом ${withGrade}/${rows.length}`)

  // --- 2. Готовые медианы для сверки ---
  const statsUrl = `${BASE}/salary-stats/by-filter?specializations=${encodeURIComponent(specs)}`
  console.log('\n② /salary-stats/by-filter (готовые медианы Hirify, без ключа) …')
  try {
    const stats = await getJson(statsUrl, false)
    console.log('   ✅ Ответ:')
    console.log('   ' + JSON.stringify(stats, null, 2).split('\n').join('\n   '))
  } catch (e: any) {
    console.log(`   ⚠ Не удалось: ${e.message}`)
  }

  // --- 3. Коннектор end-to-end: сырьё → RawVacancy → фильтр релевантности ---
  const profession = prof
  console.log(
    `\n③ Коннектор hirifySource → "${profession}", рынок=СНГ ` +
      (full ? '(ВСЕ страницы профессии)' : `(${pages} страниц — для полного покрытия добавь --full)`) +
      ' …',
  )
  // includeNoSalary: тянем и вакансии без зарплаты — они нужны для навыков
  // (популярность/уровень). Медиана и цена их сами игнорируют.
  const raw = await hirifySource.fetch({ profession, market: 'cis', maxPages: pages, includeNoSalary: true })
  const rawWithSalary = raw.filter((v) => typeof v.salaryUsd === 'number').length
  console.log(
    `   📥 Сырых всего: ${raw.length} (из них с зарплатой: ${rawWithSalary})${full ? ' — полное покрытие профессии' : ''}`,
  )

  const { kept, dropped } = filterByRelevance(raw)
  console.log(`   ✅ Прошли фильтр релевантности ("${profession}"): ${kept.length}`)
  console.log(`   ❌ Отсеяно (другие роли):                       ${dropped.length}`)

  console.log('\n   --- Топ-5 релевантных (как увидит расчёт медианы) ---')
  for (const v of kept.slice(0, 5)) {
    console.log('   ' + '─'.repeat(76))
    console.log(`   ${v.title}  [${v.employer ?? '—'}]`)
    console.log(`   salaryUsd=${v.salaryUsd} (${v.market}, период=месяц), грейд=${v.grade ?? '—'}, страна=${v.location.country ?? '—'}`)
    console.log(`   навыки(${v.skills.length}): ${v.skills.slice(0, 8).join(', ')}`)
  }
  console.log('   ' + '─'.repeat(76))

  // Прикидка медианы по релевантным (без чистки выбросов — это только sanity-check)
  const usd = kept.map((v) => v.salaryUsd!).filter((n) => typeof n === 'number').sort((a, b) => a - b)
  if (usd.length >= 1) {
    const med = usd[Math.floor(usd.length / 2)]
    console.log(`\n   Грубая медиана по ${usd.length} релевантным: ~$${med}/мес (≈ ${Math.round((med * 95) / 100) * 100} ₽ при 95 ₽/$)`)
    console.log('   Сверь с готовой медианой Hirify из блока ② — должны быть одного порядка.')
  }

  // --- 4. Справочник навыков: какие коды тегов валидны для фильтра skills= ---
  console.log('\n④ /partner/dictionary/skills — реальные коды навыков для фильтрации на стороне API …')
  const searches = ['copywriting', 'копирайт', 'content', 'smm', 'seo', 'target', 'контент']
  for (const q of searches) {
    const dictUrl = `${BASE}/partner/dictionary/skills?search=${encodeURIComponent(q)}&limit=8`
    try {
      const dict = await getJson(dictUrl, true)
      const items = Array.isArray(dict) ? dict : dict?.data ?? []
      const pairs = items.map((it: any) => `${it.code ?? it.name}${it.name && it.name !== it.code ? ` («${it.name}»)` : ''}`)
      console.log(`   search="${q}": ${pairs.length ? pairs.join(', ') : '— ничего'}`)
    } catch (e: any) {
      console.log(`   search="${q}": ⚠ ${e.message.split('\n')[0]}`)
    }
  }

  // --- 5. LLM-классификация по задачам (граница из PROFESSIONS.md) ---
  // Проверяем кандидатов keyword-фильтра по СУТИ работы. Классифицируем
  // параллельно (пул 5), кэшируется — повторный запуск бесплатен.
  // Потолок классификации — ради цены диагностики. При --full снимаем (все).
  const CLASSIFY_CAP = full ? kept.length : 80
  const toClassify = kept.slice(0, CLASSIFY_CAP)
  if (!full && kept.length > CLASSIFY_CAP) {
    console.log(`\n⚠ Классифицирую только первые ${CLASSIFY_CAP} из ${kept.length} (потолок пробника). Для полного покрытия — --full.`)
  }
  const confirmedVacancies: RawVacancy[] = []

  if (!process.env.OPENAI_API_KEY) {
    console.log('\n⑤ LLM-классификация пропущена: нет OPENAI_API_KEY в .env.local.')
  } else if (toClassify.length === 0) {
    console.log('\n⑤ LLM-классификация: нет кандидатов после фильтра.')
  } else {
    console.log(`\n⑤ LLM-классификация по задачам → ${toClassify.length} кандидатов (цель: "${profession}") …`)

    // Параллельный пул, чтобы не ждать сотни последовательных запросов.
    const results: Array<ClassificationResult | { profession: undefined; reason: string }> = new Array(toClassify.length)
    let idx = 0
    async function worker() {
      while (idx < toClassify.length) {
        const i = idx++
        const v = toClassify[i]
        try {
          results[i] = await classifyProfession({
            cacheKey: `${v.source}/${v.sourceId}`,
            title: v.title,
            text: v.text,
            skills: v.skills,
            grade: v.grade ?? null,
          })
        } catch (e: any) {
          results[i] = { profession: undefined, reason: `ошибка: ${e.message?.split('\n')[0] ?? e}` }
        }
      }
    }
    await Promise.all(Array.from({ length: 5 }, worker))
    flushClassifierCache()

    let confirmed = 0
    let reclassified = 0
    let nulled = 0
    let errored = 0
    toClassify.forEach((v, i) => {
      const r = results[i]
      let mark: string
      if (r.profession === profession) {
        confirmed++
        confirmedVacancies.push(v)
        mark = '✅ наш'
      } else if (r.profession === null) {
        nulled++
        mark = '🚫 null'
      } else if (r.profession === undefined) {
        errored++
        mark = '⚠ ошибка'
      } else {
        reclassified++
        mark = `↪ ${r.profession}`
      }
      // Печатаем только первые 12 — чтобы вывод был читаемым.
      if (i < 12) {
        console.log(`   ${mark.padEnd(22)} ${v.title}`)
        console.log(`       причина: ${r.reason}`)
      }
    })
    if (toClassify.length > 12) console.log(`   … и ещё ${toClassify.length - 12} (показаны первые 12)`)
    console.log(
      `\n   Итог: подтверждено как "${profession}" — ${confirmed}, ` +
        `переклассифицировано — ${reclassified}, в null — ${nulled}${errored ? `, ошибок — ${errored}` : ''}.`,
    )
  }

  // --- 6. Расчёт диапазона по методологии v2 (СНГ-рынок) ---
  console.log('\n⑥ Диапазон зарплат, рынок СНГ (методология v2: p25 / медиана / p75) …')
  if (confirmedVacancies.length === 0) {
    console.log('   Нет подтверждённых вакансий — расчёт пропущен.')
  } else {
    const stats = computeMarketStats(confirmedVacancies, 'cis')
    const fx = USD_RUB // грубый курс ₽/$ только для наглядности
    const rub = (usd: number) => (Math.round((usd * fx) / 100) * 100).toLocaleString('ru-RU')
    console.log(`   Вакансий в расчёте: ${stats.sampleSize} (после границ выбросов)`)
    console.log(`   p25:    $${stats.p25}/мес  (≈ ${rub(stats.p25)} ₽)`)
    console.log(`   медиана:$${stats.median}/мес  (≈ ${rub(stats.median)} ₽)`)
    console.log(`   p75:    $${stats.p75}/мес  (≈ ${rub(stats.p75)} ₽)`)
    const note = stats.sufficient && stats.sampleSize < SMALL_SAMPLE_NOTE_BELOW ? ' (с пометкой «выборка небольшая»)' : ''
    console.log(`   Достаточно данных (≥${MIN_MARKET_SAMPLE}): ${stats.sufficient ? 'да' + note : 'НЕТ — на сайте показали бы «мало данных»'}`)
    console.log('   Сверь медиану с блоком ② (та — по всей нише, профессия будет отличаться).')
  }

  // --- 6.5 Топ навыков: сырьё vs после чистки и склейки синонимов ---
  console.log('\n⑥·⑤ Топ навыков (чистка мусора + склейка синонимов) …')
  if (confirmedVacancies.length === 0) {
    console.log('   Нет подтверждённых вакансий.')
  } else {
    // Сырой топ (как приходит из источника) — для контраста.
    const rawFreq = new Map<string, number>()
    for (const v of confirmedVacancies) {
      const seen = new Set<string>()
      for (const raw of v.skills) {
        const key = raw.trim().toLowerCase()
        if (!key || seen.has(key)) continue
        seen.add(key)
        rawFreq.set(key, (rawFreq.get(key) ?? 0) + 1)
      }
    }
    const rawTop = [...rawFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
    console.log(`   Сырьё (топ-8): ${rawTop.map(([n, c]) => `${n}(${c})`).join(', ')}`)

    // Топ только со словарём-сидом.
    const seedTop = rankSkills(confirmedVacancies, profession, 9)
    console.log('   ТОП-9 (только словарь-сид):')
    for (const r of seedTop) {
      console.log(`       ${r.name}: ${Math.round(r.frequency * 100)}% (${r.count} вак.)`)
    }
  }

  // --- 6.6 ИИ-нормализатор навыков: дочищает словарь-сид ---
  let skillOverride: SkillOverride | undefined
  if (!process.env.OPENAI_API_KEY) {
    console.log('\n⑥·⑥ ИИ-нормализатор навыков пропущен: нет OPENAI_API_KEY.')
  } else if (confirmedVacancies.length > 0) {
    const tags = uniqueSkillKeys(confirmedVacancies)
    console.log(`\n⑥·⑥ ИИ-нормализатор навыков → ${tags.length} уникальных тегов (кэшируется) …`)
    const { override, errors } = await buildSkillOverride(tags, { concurrency: 5 })
    flushSkillNormalizerCache()
    skillOverride = override
    // Сводка вердиктов.
    let nSkill = 0, nIndustry = 0, nNoise = 0
    for (const [, v] of override) {
      if (v.kind === 'skill') nSkill++
      else if (v.kind === 'industry') nIndustry++
      else nNoise++
    }
    console.log(`   Вердикты: навыки ${nSkill}, отрасли ${nIndustry}, шум ${nNoise}${errors ? `, ошибок ${errors}` : ''}`)

    const refinedTop = rankSkills(confirmedVacancies, profession, 9, override)
    console.log('   ТОП-9 (после ИИ-нормализатора) — то, что пойдёт на лендинг:')
    for (const r of refinedTop) {
      console.log(`       ${r.name}: ${Math.round(r.frequency * 100)}% (${r.count} вак.)`)
    }
    console.log(`   Кэш нормализатора: ${skillNormalizerCacheSize()} тегов (повторный прогон бесплатный).`)
  }

  // Дальше расчёты идут по ОЧИЩЕННЫМ навыкам (как будет в реальном пайплайне).
  const confirmedClean = cleanVacancySkills(confirmedVacancies, profession, skillOverride)

  // --- 7. Грейдовые надбавки навыков (сегодняшняя работа, этап 2) ---
  console.log('\n⑦ Звёзды-уровни по грейдам (junior/middle/senior) на живых данных …')
  if (confirmedVacancies.length === 0) {
    console.log('   Нет подтверждённых вакансий — расчёт пропущен.')
  } else {
    // Сначала просто покажем, сколько вакансий в каждой грейдовой полосе —
    // звёзды появятся, только если в полосе ≥ 30 вакансий с навыком.
    // Считаем двумя способами: только по метке Hirify и с добором из названия —
    // видно, сколько уровней добавляет разбор заголовка.
    const distLabel: Record<string, number> = { junior: 0, middle: 0, senior: 0, 'без грейда': 0 }
    const distDerived: Record<string, number> = { junior: 0, middle: 0, senior: 0, 'без грейда': 0 }
    for (const v of confirmedVacancies) {
      distLabel[normalizeGrade(v.grade) ?? 'без грейда']++
      distDerived[gradeBandOf(v) ?? 'без грейда']++
    }
    console.log(
      `   Только метка Hirify:   junior ${distLabel.junior}, middle ${distLabel.middle}, ` +
        `senior ${distLabel.senior}, без грейда ${distLabel['без грейда']}`,
    )
    console.log(
      `   + добор из названия:   junior ${distDerived.junior}, middle ${distDerived.middle}, ` +
        `senior ${distDerived.senior}, без грейда ${distDerived['без грейда']} (всего ${confirmedVacancies.length})`,
    )

    const byGrade = skillPremiumsByGrade(confirmedClean)
    for (const band of BAND_ORDER) {
      const b = byGrade.bands[band]
      const level = band === 'junior' ? 'Базовый' : band === 'middle' ? 'Уверенный' : 'Экспертный'
      if (!b.ok) {
        console.log(`   ${band} («${level}»): ${b.n} вакансий — мало данных для надбавок (${b.reason ?? ''})`)
        continue
      }
      if (b.premiums.length === 0) {
        console.log(`   ${band} («${level}»): ${b.n} вакансий — значимых навыков нет (порог ${MIN_MARKET_SAMPLE} + значимость)`)
        continue
      }
      console.log(`   ${band} («${level}»): ${b.n} вакансий, значимых навыков ${b.premiums.length}:`)
      for (const p of b.premiums.slice(0, 6)) {
        console.log(`       ${p.skill}: +${Math.round(p.pct * 100)}% (по ${p.count} вакансиям)`)
      }
    }
    console.log(
      `\n   Если почти везде «мало данных» — это ожидаемо на узкой выборке: грейд указан не у всех,\n` +
        `   а в полосе нужно ≥${MIN_MARKET_SAMPLE} вакансий И статистическая значимость надбавки.\n` +
        `   Это сигнал, сколько данных Хайрифая реально нужно копить.`,
    )
  }

  // --- 8. Требуемый уровень навыка по рынку (подсказки к звёздам) ---
  console.log('\n⑧ Какой уровень владения ждёт рынок (по топ-навыкам) …')
  if (!process.env.OPENAI_API_KEY) {
    console.log('   Пропущено: нет OPENAI_API_KEY.')
  } else if (confirmedClean.length === 0) {
    console.log('   Нет подтверждённых вакансий.')
  } else {
    const topForLevels = rankSkills(confirmedClean, profession, 9)
    const levelName: Record<SkillLevel, string> = {
      basic: 'Базовый',
      confident: 'Уверенный',
      expert: 'Экспертный',
    }
    for (const skill of topForLevels) {
      // По каждой вакансии, где навык есть, спрашиваем требуемый уровень.
      const withSkill = confirmedClean.filter((v) => v.skills.includes(skill.name))
      const results = await Promise.all(
        withSkill.map(async (v) => {
          try {
            const r = await extractSkillLevel({
              cacheKey: `${v.source}/${v.sourceId}::${skill.name.toLowerCase()}`,
              skill: skill.name,
              title: v.title,
              text: v.text,
            })
            return r
          } catch {
            return { level: null, strength: null, evidence: '' } as const
          }
        }),
      )
      const summary = summarizeSkillLevel(skill.name, results.map((r) => r.level))
      const strength = summarizeRequirementStrength(skill.name, results.map((r) => r.strength))
      const ev = results.find((r) => r.level === summary.typical && r.evidence)?.evidence

      // Уровень владения.
      let levelStr: string
      if (summary.typical) {
        levelStr = `уровень «${levelName[summary.typical]}» (${Math.round(summary.typicalShare * 100)}% из ${summary.stated} с указанием)`
      } else if (summary.stated === 0) {
        levelStr = 'уровень не указан'
      } else {
        levelStr = `уровень указан лишь в ${summary.stated} (<3) — пока без звезды`
      }
      // Сила требования.
      let strengthStr: string
      if (strength.typical) {
        const s = strength.typical === 'required' ? 'обязательное' : 'желательное'
        strengthStr = `чаще ${s} (${Math.round(strength.typicalShare * 100)}% из ${strength.stated})`
      } else if (strength.stated === 0) {
        strengthStr = 'сила требования не указана'
      } else {
        strengthStr = `сила указана лишь в ${strength.stated} (<3)`
      }

      console.log(`   ${skill.name} [${skill.count} вак.]: ${levelStr}; ${strengthStr}` + (ev ? ` — напр. «${ev}»` : ''))
    }
    flushSkillLevelCache()
    console.log('   Подсказку к каждому уровню (текст для тултипа) сгенерируем следующим шагом.')
  }

  console.log('\nГотово. ⑥ диапазон v2 · ⑥·⑥ навыки (ИИ) · ⑦ грейды · ⑧ уровень по рынку.\n')
}

main().catch((e) => {
  console.error('\n❌ Ошибка probe-hirify:', e)
  process.exit(1)
})
