/**
 * Финальный пайплайн сбора данных для калькулятора.
 *
 * Что делает:
 *   1. Один раз скачивает все Telegram-каналы (`fetchAllChannels`),
 *      прогоняет кандидаты через LLM-extractor и распределяет результаты
 *      по 8 профессиям (профессия определяется самим extractor'ом).
 *   2. Для каждой из 8 профессий параллельно вызывает Habr-коннектор
 *      (там, где в PROFESSION_KEYWORDS заданы habr-keyword'ы).
 *   3. Применяет `filterByRelevance` (пост-фильтр заголовков по
 *      RELEVANCE_MARKERS).
 *   4. Применяет спам-фильтр методологии (короткие тексты, MLM,
 *      агентства, выбросы > 3 SD / < 0.3× медианы).
 *   5. Дедуп: внутри источника по (source, sourceId), между источниками
 *      fuzzy-match по (employer, title, city, salary). При склейке
 *      приоритет источника: Telegram > Habr.
 *   6. Считает: base_salary (медиана точек вилки), vacancy_count,
 *      remote_share, top-навыки с frequency и salary_impact.
 *   7. Округляет финальные числа до 100 ₽.
 *   8. Пишет `src/data/<profession>.json` по схеме, которую читает
 *      `/api/salary` и фронт.
 *
 * Запуск:
 *   npm run update-data                       # все 8 профессий, все источники
 *   npm run update-data -- Копирайтер         # только одну
 *   npm run update-data -- --no-llm           # без вызовов OpenAI,
 *                                               только то, что есть в кэше
 *   npm run update-data -- --no-habr          # без Habr
 *   npm run update-data -- --no-hcareers      # без h.careers
 *   npm run update-data -- --no-telegram      # без Telegram
 *
 * Принципы (см. METHODOLOGY.md):
 *   - точность важнее охвата: < 30 вакансий → API вернёт insufficient_data;
 *   - свежие данные важнее объёма: Telegram-посты старше 30 дней не берём;
 *   - чёткие выверенные цифры: округление до 100 ₽ на финальном шаге.
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal() // должен быть до любого кода, читающего process.env

import * as fs from 'fs'
import * as path from 'path'

import { habrSource } from '../lib/sources/habr'
import { hcareersSource } from '../lib/sources/hcareers'
import { fetchAllChannels, type TelegramPost } from '../lib/sources/telegram'
import {
  extractFromPost,
  toRawVacancy,
  type ExtractedVacancy,
} from '../lib/extractors/telegramExtractor'
import { flushCache, getCached, cacheSize } from '../lib/extractors/cache'
import type { RawVacancy } from '../lib/sources/types'
import { PROFESSION_KEYWORDS } from '../lib/sources/types'
import { filterByRelevance } from '../lib/filters/relevance'
import { filterSpam } from '../lib/filters/spam'
import { dedupeCrossSource } from '../lib/dedupe'
import {
  analyzeSkills,
  baseMedianRub,
  remoteShare,
  roundToHundred,
  type SkillStat,
} from '../lib/calc'

// ============================================
// КОНФИГ ПРОФЕССИЙ И ФАЙЛОВ
// ============================================

interface ProfessionConfig {
  /** Канонический ключ — должен совпадать с `RawVacancy.profession` и enum'ом extractor'a. */
  name: string
  /** Имя файла в src/data/. Совпадает с маппингом в src/app/api/salary/route.ts. */
  filename: string
  /** Шаблон описания для пользователя (видно в UI). */
  description: (count: number) => string
}

const PROFESSIONS: ProfessionConfig[] = [
  {
    name: 'Копирайтер',
    filename: 'copywriter.json',
    description: (n) => `Медианная зарплата копирайтера в России на основе ${n} актуальных вакансий`,
  },
  {
    name: 'Редактор',
    filename: 'editor.json',
    description: (n) => `Медианная зарплата редактора в России на основе ${n} актуальных вакансий`,
  },
  {
    name: 'UX-редактор',
    filename: 'ux-editor.json',
    description: (n) => `Медианная зарплата UX-редактора в России на основе ${n} актуальных вакансий`,
  },
  {
    name: 'Контент-маркетолог',
    filename: 'content-marketer.json',
    description: (n) => `Медианная зарплата контент-маркетолога в России на основе ${n} актуальных вакансий`,
  },
  {
    name: 'Технический писатель',
    filename: 'technical-writer.json',
    description: (n) => `Медианная зарплата технического писателя в России на основе ${n} актуальных вакансий`,
  },
  {
    name: 'SMM-специалист',
    filename: 'smm.json',
    description: (n) => `Медианная зарплата SMM-специалиста в России на основе ${n} актуальных вакансий`,
  },
  {
    name: 'Таргетолог',
    filename: 'targetolog.json',
    description: (n) => `Медианная зарплата таргетолога в России на основе ${n} актуальных вакансий`,
  },
  {
    name: 'SEO-специалист',
    filename: 'seo.json',
    description: (n) => `Медианная зарплата SEO-специалиста в России на основе ${n} актуальных вакансий`,
  },
]

// ============================================
// СЛОВАРИ ДЛЯ ВЫВОДА
// ============================================
//
// Icons + описания уровней — сейчас зашиты в код. По методологии планируется
// раз в 3 месяца обновлять описания через LLM (см. roadmap). Пока — статика,
// fallback генерирует общий шаблон. Если навык неизвестен — это не критично,
// у нас есть базовое описание.

const SKILL_ICONS: Record<string, string> = {
  'seo': '🔎', 'smm': '📱', 'email': '📧', 'контент': '📈',
  'ux': '✨', 'лендинг': '🎯', 'редакт': '✏️', 'техническ': '📋',
  'креатив': '💡', 'figma': '🎨', 'tilda': '🌐', 'конструктор': '🌐',
  'английск': '🇬🇧', 'аналитик': '📊', 'b2b': '🏢', 'ии': '🤖',
  'таргет': '🎯', 'контекстн': '📢', 'яндекс': '🔍', 'google': '🔍',
  'метрик': '📊', 'линкбилд': '🔗', 'семантик': '🗂️',
  'видео': '🎬', 'reels': '🎬', 'stories': '📸',
  'influence': '🤝', 'блогер': '🤝',
  'markdown': '📝', 'api': '🔌', 'документ': '📑',
}

function getSkillIcon(name: string): string {
  const lower = name.toLowerCase()
  for (const [key, icon] of Object.entries(SKILL_ICONS)) {
    if (lower.includes(key)) return icon
  }
  return '💼'
}

function generateSkillId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function getSkillDescriptions(name: string): { basic: string; confident: string; expert: string } {
  return {
    basic: `Знаю основы — ${name.toLowerCase()}`,
    confident: `Уверенно работаю с навыком «${name}»`,
    expert: `Эксперт в «${name}», использую на сложных проектах`,
  }
}

// ============================================
// ВЫХОДНОЙ ФОРМАТ JSON
// ============================================

interface SkillLevelOut {
  name: string
  description: string
  salary_impact: number
}

interface SkillOut {
  id: string
  name: string
  icon: string
  /** Доля вакансий, где навык упомянут. Для будущей автосортировки. */
  frequency: number
  levels: { basic: SkillLevelOut; confident: SkillLevelOut; expert: SkillLevelOut }
}

interface ProfessionDataOut {
  profession: string
  base_salary: number
  description: string
  regions: {
    russia: {
      name: 'Вся Россия'
      median_salary: number
      vacancy_count: number
      /** Доля вакансий с удалёнкой (0..1). null, если данных мало. */
      remote_share: number | null
    }
  }
  skills: SkillOut[]
  meta: {
    updated_at: string
    total_vacancies: number
    data_source: string
    /** Сколько кросс-источниковых дубликатов было склеено в этом прогоне. */
    deduped: number
  }
}

function buildProfessionData(
  cfg: ProfessionConfig,
  uniqueVacancies: RawVacancy[],
  skills: SkillStat[],
  dedupedCount: number,
  sources: string[],
): ProfessionDataOut {
  const medianRub = baseMedianRub(uniqueVacancies)
  const baseSalary = roundToHundred(medianRub)
  const remote = remoteShare(uniqueVacancies)

  const skillsOut: SkillOut[] = skills.map((s) => {
    const impactRounded = roundToHundred(s.salary_impact)
    const descriptions = getSkillDescriptions(s.name)
    return {
      id: generateSkillId(s.name),
      name: s.name,
      icon: getSkillIcon(s.name),
      frequency: Math.round(s.frequency * 1000) / 1000, // 3 знака после запятой
      levels: {
        basic: {
          name: 'Базовый',
          description: descriptions.basic,
          salary_impact: roundToHundred(impactRounded * 0.3),
        },
        confident: {
          name: 'Уверенный',
          description: descriptions.confident,
          salary_impact: roundToHundred(impactRounded * 0.6),
        },
        expert: {
          name: 'Экспертный',
          description: descriptions.expert,
          salary_impact: impactRounded,
        },
      },
    }
  })

  return {
    profession: cfg.name,
    base_salary: baseSalary,
    description: cfg.description(uniqueVacancies.length),
    regions: {
      russia: {
        name: 'Вся Россия',
        median_salary: baseSalary,
        vacancy_count: uniqueVacancies.length,
        remote_share: remote,
      },
    },
    skills: skillsOut,
    meta: {
      updated_at: new Date().toISOString(),
      total_vacancies: uniqueVacancies.length,
      data_source: sources.join(' + ') || 'нет данных',
      deduped: dedupedCount,
    },
  }
}

// ============================================
// ШАГ 1. TELEGRAM → RAW VACANCIES
// ============================================

interface TelegramResult {
  /** RawVacancy, сгруппированные по профессии. */
  byProfession: Map<string, RawVacancy[]>
  /** Общая статистика для лога. */
  stats: {
    totalPosts: number
    looksLikeVacancy: number
    extractedAsVacancy: number
    skippedFromCache: number
    llmCalls: number
    llmErrors: number
    droppedNotMonthly: number
    droppedNoSalary: number
    droppedNoProfession: number
  }
}

async function collectTelegram(options: { noLlm: boolean }): Promise<TelegramResult> {
  console.log('\n📡 Скачиваем Telegram-каналы…')
  const posts = await fetchAllChannels({ maxPages: 3, freshDays: 30 })
  const candidates = posts.filter((p) => p.looksLikeVacancy)
  console.log(
    `[telegram] всего постов: ${posts.length}, кандидатов в LLM: ${candidates.length}`,
  )

  const byProfession = new Map<string, RawVacancy[]>()
  const stats: TelegramResult['stats'] = {
    totalPosts: posts.length,
    looksLikeVacancy: candidates.length,
    extractedAsVacancy: 0,
    skippedFromCache: 0,
    llmCalls: 0,
    llmErrors: 0,
    droppedNotMonthly: 0,
    droppedNoSalary: 0,
    droppedNoProfession: 0,
  }

  for (let i = 0; i < candidates.length; i++) {
    const post = candidates[i]
    let extracted: ExtractedVacancy | undefined

    const cached = getCached<ExtractedVacancy>(post.sourceId)
    if (cached) {
      extracted = cached
      stats.skippedFromCache++
    } else if (options.noLlm) {
      // В режиме --no-llm не дёргаем модель — пропускаем некэшированные.
      continue
    } else {
      try {
        extracted = await extractFromPost(post)
        stats.llmCalls++
      } catch (e) {
        stats.llmErrors++
        if (stats.llmErrors <= 3) {
          console.warn(`[telegram] LLM-ошибка на ${post.url}: ${(e as Error).message}`)
        }
        continue
      }
    }

    if (!extracted) continue

    if (!extracted.is_vacancy) continue
    if (!extracted.is_monthly_salary) {
      stats.droppedNotMonthly++
      continue
    }
    if (extracted.salary.from === null && extracted.salary.to === null) {
      stats.droppedNoSalary++
      continue
    }
    if (!extracted.profession) {
      stats.droppedNoProfession++
      continue
    }

    const raw = toRawVacancy(post, extracted)
    if (!raw) continue

    stats.extractedAsVacancy++
    const list = byProfession.get(raw.profession) ?? []
    list.push(raw)
    byProfession.set(raw.profession, list)

    // Каждые 25 LLM-вызовов — flush кэша, чтобы при падении не потерять прогресс.
    if (stats.llmCalls > 0 && stats.llmCalls % 25 === 0) {
      flushCache()
    }
  }

  // Финальный flush кэша.
  flushCache()
  return { byProfession, stats }
}

function logTelegramStats(r: TelegramResult): void {
  const s = r.stats
  console.log(
    `[telegram] из кэша: ${s.skippedFromCache}, LLM-вызовов: ${s.llmCalls}` +
      (s.llmErrors ? `, ошибок: ${s.llmErrors}` : ''),
  )
  console.log(
    `[telegram] прошли как вакансии: ${s.extractedAsVacancy}; ` +
      `отсев: не-месячная ${s.droppedNotMonthly}, без вилки ${s.droppedNoSalary}, ` +
      `не наша профессия ${s.droppedNoProfession}`,
  )
  for (const [prof, list] of r.byProfession) {
    console.log(`[telegram] ${prof}: ${list.length} вакансий`)
  }
}

// ============================================
// ШАГ 2. HABR → RAW VACANCIES (для одной профессии)
// ============================================

async function collectHabr(profession: string): Promise<RawVacancy[]> {
  const keywords = PROFESSION_KEYWORDS[profession]?.habr ?? []
  if (keywords.length === 0) {
    // Это намеренно — Habr нерелевантен для копирайтер/SMM/таргет.
    return []
  }
  try {
    return await habrSource.fetch({ profession })
  } catch (e) {
    console.warn(`[habr] ошибка на ${profession}: ${(e as Error).message}`)
    return []
  }
}

// ============================================
// ШАГ 2.5. H.CAREERS → RAW VACANCIES (для одной профессии)
// ============================================
//
// h.careers не делит выдачу по keyword'ам, поэтому коннектор сам тянет
// общую ленту один раз и кэширует её внутри модуля. Здесь мы просто
// вызываем fetch(profession) — каждый раз получаем тот же массив с
// проставленной нужной профессией, дальше работает RELEVANCE_MARKERS.

async function collectHcareers(profession: string): Promise<RawVacancy[]> {
  try {
    return await hcareersSource.fetch({ profession })
  } catch (e) {
    console.warn(`[hcareers] ошибка на ${profession}: ${(e as Error).message}`)
    return []
  }
}

// ============================================
// ОБРАБОТКА ОДНОЙ ПРОФЕССИИ
// ============================================

interface ProcessResult {
  cfg: ProfessionConfig
  unique: RawVacancy[]
  dedupedCount: number
  skills: SkillStat[]
  sources: string[]
  /** Что пришло из каждого источника до объединения, для лога. */
  rawCounts: { telegram: number; hcareers: number; habr: number }
  /** Сколько ушло на каждом фильтре, для лога. */
  filterCounts: { afterRelevance: number; afterSpam: number }
}

async function processProfession(
  cfg: ProfessionConfig,
  telegramByProfession: Map<string, RawVacancy[]>,
  opts: { noHabr: boolean; noHcareers: boolean; noTelegram: boolean },
): Promise<ProcessResult> {
  console.log('\n┌' + '─'.repeat(60) + '┐')
  console.log(`│  📊 ${cfg.name.padEnd(54)}│`)
  console.log('└' + '─'.repeat(60) + '┘')

  const sources: string[] = []
  const telegramVacancies = opts.noTelegram ? [] : telegramByProfession.get(cfg.name) ?? []
  if (telegramVacancies.length > 0) sources.push('Telegram')

  const hcareersVacancies = opts.noHcareers ? [] : await collectHcareers(cfg.name)
  if (hcareersVacancies.length > 0) sources.push('h.careers')

  const habrVacancies = opts.noHabr ? [] : await collectHabr(cfg.name)
  if (habrVacancies.length > 0) sources.push('Habr Career')

  // Порядок важен для dedupeCrossSource — выигрывает тот, кто идёт раньше.
  // Telegram даёт богатый текст и свежесть, h.careers — структурированный
  // российский digital, Habr — самый шумный.
  const combined = [...telegramVacancies, ...hcareersVacancies, ...habrVacancies]
  console.log(
    `   собрано: Telegram=${telegramVacancies.length}, h.careers=${hcareersVacancies.length}, ` +
      `Habr=${habrVacancies.length}, всего=${combined.length}`,
  )

  // 1. Релевантность — отсев по RELEVANCE_MARKERS
  const relevance = filterByRelevance(combined)
  console.log(
    `   ✂️  релевантность: оставлено ${relevance.kept.length}, отсеяно ${relevance.dropped.length}`,
  )

  // 2. Спам-фильтр методологии
  const spam = filterSpam(relevance.kept)
  console.log(
    `   ✂️  спам/выбросы: оставлено ${spam.kept.length}, отсеяно ${spam.dropped.length}` +
      (spam.dropped.length > 0
        ? ` (${countReasons(spam.dropped.map((d) => d.reason))})`
        : ''),
  )

  // 3. Дедупликация — между источниками
  const dedupe = dedupeCrossSource(spam.kept)
  console.log(
    `   🧹 дедуп: уникальных ${dedupe.unique.length}, склеено дубликатов ${dedupe.mergedCount}`,
  )

  // 4. Анализ навыков
  const skills = analyzeSkills(dedupe.unique)
  console.log(`   🎯 навыков с положительным impact и порогом частоты: ${skills.length}`)

  return {
    cfg,
    unique: dedupe.unique,
    dedupedCount: dedupe.mergedCount,
    skills,
    sources,
    rawCounts: {
      telegram: telegramVacancies.length,
      hcareers: hcareersVacancies.length,
      habr: habrVacancies.length,
    },
    filterCounts: { afterRelevance: relevance.kept.length, afterSpam: spam.kept.length },
  }
}

function countReasons(reasons: string[]): string {
  const map = new Map<string, number>()
  for (const r of reasons) map.set(r, (map.get(r) ?? 0) + 1)
  return [...map.entries()].map(([k, v]) => `${k}:${v}`).join(', ')
}

// ============================================
// ЗАПИСЬ JSON
// ============================================

function writeJson(cfg: ProfessionConfig, data: ProfessionDataOut): void {
  const filePath = path.join(process.cwd(), 'src', 'data', cfg.filename)
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8')
  console.log(`   💾 записано: src/data/${cfg.filename}`)
}

// ============================================
// MAIN
// ============================================

interface RunOptions {
  target: string | null
  noLlm: boolean
  noHabr: boolean
  noHcareers: boolean
  noTelegram: boolean
}

function parseArgs(argv: string[]): RunOptions {
  const opts: RunOptions = {
    target: null,
    noLlm: false,
    noHabr: false,
    noHcareers: false,
    noTelegram: false,
  }
  for (const a of argv) {
    if (a === '--no-llm') opts.noLlm = true
    else if (a === '--no-habr') opts.noHabr = true
    else if (a === '--no-hcareers') opts.noHcareers = true
    else if (a === '--no-telegram') opts.noTelegram = true
    else if (!a.startsWith('--') && !opts.target) opts.target = a
  }
  return opts
}

function resolveProfessions(target: string | null): ProfessionConfig[] {
  if (!target) return PROFESSIONS
  const found = PROFESSIONS.find(
    (p) =>
      p.name.toLowerCase() === target.toLowerCase() ||
      p.filename.replace('.json', '').toLowerCase() === target.toLowerCase(),
  )
  if (!found) {
    console.error(`\n⚠️  Профессия "${target}" не найдена. Доступные:`)
    PROFESSIONS.forEach((p) => console.error(`   - ${p.name} (${p.filename.replace('.json', '')})`))
    process.exit(1)
  }
  return [found]
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const profs = resolveProfessions(opts.target)

  console.log('\n╔════════════════════════════════════════════════════════════════╗')
  console.log('║   DIGITAL SALARY — пайплайн обновления данных                  ║')
  console.log('╚════════════════════════════════════════════════════════════════╝')
  console.log(`Профессии: ${profs.map((p) => p.name).join(', ')}`)
  console.log(
    `Опции: ${opts.noLlm ? 'NO-LLM ' : ''}${opts.noHabr ? 'NO-HABR ' : ''}${opts.noHcareers ? 'NO-HCAREERS ' : ''}${opts.noTelegram ? 'NO-TELEGRAM ' : ''}`.trim() ||
      'все источники',
  )

  const startTime = Date.now()

  // Telegram качаем один раз для всех профессий (так быстрее: один обход
  // каналов и один LLM-проход по постам, профессию определяет extractor).
  let telegramByProfession = new Map<string, RawVacancy[]>()
  if (!opts.noTelegram) {
    const tg = await collectTelegram({ noLlm: opts.noLlm })
    logTelegramStats(tg)
    telegramByProfession = tg.byProfession
  } else {
    console.log('\n📡 Telegram отключён флагом --no-telegram.')
  }

  let writeCount = 0
  const summary: Array<{ name: string; count: number; salary: number }> = []
  for (const cfg of profs) {
    try {
      const result = await processProfession(cfg, telegramByProfession, {
        noHabr: opts.noHabr,
        noHcareers: opts.noHcareers,
        noTelegram: opts.noTelegram,
      })
      const data = buildProfessionData(
        cfg,
        result.unique,
        result.skills,
        result.dedupedCount,
        result.sources,
      )
      writeJson(cfg, data)
      writeCount++
      summary.push({
        name: cfg.name,
        count: result.unique.length,
        salary: data.base_salary,
      })
    } catch (e) {
      console.error(`\n❌ Ошибка при обработке "${cfg.name}":`, e)
    }
  }

  const elapsed = Math.round((Date.now() - startTime) / 1000)
  console.log('\n╔════════════════════════════════════════════════════════════════╗')
  console.log(`║   ✅ ГОТОВО: ${writeCount}/${profs.length} профессий записано, ${elapsed} сек`.padEnd(65) + '║')
  console.log('╚════════════════════════════════════════════════════════════════╝')
  console.log('\nИтоги по профессиям:')
  for (const s of summary) {
    const note = s.count < 30 ? ' (мало для медианы, API вернёт insufficient_data)' : ''
    console.log(`   ${s.name.padEnd(28)}  ${String(s.count).padStart(5)} вакансий, медиана ${s.salary.toLocaleString('ru-RU')} ₽${note}`)
  }
  console.log(`\nКэш extractor'a: ${cacheSize()} записей.\n`)
}

main().catch((e) => {
  console.error('\n❌ КРИТИЧЕСКАЯ ОШИБКА:', e)
  process.exit(1)
})
