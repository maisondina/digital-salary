/**
 * Превью расчёта ИЗ КОПИЛКИ (Supabase) — то, что увидит сайт, но в консоли.
 *
 * Цепочка: читаем вакансии из базы (окно спроса 180 дн., рынок СНГ, включая
 * без зарплаты) → грубое сито релевантности → ИИ-классификация по сути →
 * чистка навыков (ИИ-нормализатор) → computeProfession (деньги по адаптивному
 * окну, популярность по 180 дн.) → ИИ-уровень и сила требования по топ-навыкам.
 *
 * Это ещё не запись в витрину сайта — это проверка всей цепочки на реальных
 * накопленных данных. Запись JSON и фронт — следующий шаг.
 *
 * Запуск:
 *   npm run preview                      # копирайтер
 *   npm run preview -- --prof "UX-редактор"
 *   npm run preview -- --no-levels       # без ИИ-уровней (быстрее/дешевле)
 */

import { loadEnvLocal } from '../lib/env'
loadEnvLocal()

import { isStoreConfigured, readVacancies } from '../lib/db/vacancyStore'
import { filterByRelevance } from '../lib/filters/relevance'
import { classifyProfession, flushClassifierCache } from '../lib/extractors/classifyProfession'
import { buildSkillOverride, flushSkillNormalizerCache } from '../lib/extractors/normalizeSkillsLLM'
import {
  extractSkillLevel,
  summarizeSkillLevel,
  summarizeRequirementStrength,
  flushSkillLevelCache,
  type SkillLevel,
} from '../lib/extractors/extractSkillLevel'
import { cleanVacancySkills, uniqueSkillKeys } from '../lib/calc/skillRanking'
import { computeProfession } from '../lib/calc/computeProfession'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const FX = USD_RUB
const rub = (usd: number) => (Math.round((usd * FX) / 100) * 100).toLocaleString('ru-RU')

function arg(flag: string): string | null {
  const i = process.argv.indexOf(flag)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null
}

async function classifyToProfession(candidates: RawVacancy[], profession: string): Promise<RawVacancy[]> {
  const confirmed: RawVacancy[] = []
  let idx = 0
  async function worker() {
    while (idx < candidates.length) {
      const v = candidates[idx++]
      try {
        const r = await classifyProfession({
          cacheKey: `${v.source}/${v.sourceId}`,
          title: v.title,
          text: v.text,
          skills: v.skills,
          grade: v.grade ?? null,
        })
        if (r.profession === profession) confirmed.push(v)
      } catch {
        /* пропускаем сбойную */
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker))
  flushClassifierCache()
  return confirmed
}

const levelName: Record<SkillLevel, string> = { basic: 'Базовый', confident: 'Уверенный', expert: 'Экспертный' }

async function main() {
  const profession = arg('--prof') || 'Копирайтер'
  const noLevels = process.argv.includes('--no-levels')

  console.log('\n=== Превью расчёта из копилки ===')
  console.log(`Профессия: ${profession}\n`)

  if (!isStoreConfigured()) {
    console.error('❌ Копилка недоступна (SUPABASE_*). См. npm run check-db.')
    process.exit(1)
  }

  // 1. Читаем окно спроса (180 дн.), СНГ, включая без зарплаты.
  const all = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  console.log(`① Прочитано из копилки (СНГ, ≤180 дн.): ${all.length}`)
  if (all.length === 0) {
    console.log('   Копилка пуста — сначала запусти npm run collect.')
    process.exit(0)
  }

  // 2. Грубое сито релевантности по профессии.
  const { kept } = filterByRelevance(all.map((v) => ({ ...v, profession })))
  console.log(`② Прошли сито релевантности «${profession}»: ${kept.length}`)

  // 3. ИИ-классификация по сути → подтверждённые.
  if (!process.env.OPENAI_API_KEY) {
    console.error('❌ Нет OPENAI_API_KEY — нужен для классификации/навыков.')
    process.exit(1)
  }
  console.log(`③ ИИ-классификация ${kept.length} кандидатов … (кэшируется)`)
  const confirmed = await classifyToProfession(kept, profession)
  console.log(`   подтверждено как «${profession}»: ${confirmed.length}`)
  if (confirmed.length === 0) {
    console.log('   Нет подтверждённых вакансий — для этой профессии данных пока нет.')
    process.exit(0)
  }

  // 4. ИИ-нормализатор навыков → чистка.
  const { override } = await buildSkillOverride(uniqueSkillKeys(confirmed), { concurrency: 5 })
  flushSkillNormalizerCache()
  const clean = cleanVacancySkills(confirmed, profession, override)

  // 5. Расчёт: деньги (адаптивное окно) + популярность.
  const res = computeProfession(clean, profession, { skillOverride: override })

  console.log('\n④ ДЕНЬГИ (рынок СНГ, методология v2):')
  if (res.money) {
    const note = res.money.smallSampleNote ? ' (выборка небольшая)' : ''
    const enough = res.money.sufficient ? 'да' : 'НЕТ — на сайте «мало данных»'
    console.log(`   Окно: последние ${res.money.windowDays} дн. — вакансий с зарплатой ${res.money.sampleSize}${note}`)
    console.log(`   p25:    $${res.money.p25}/мес  ≈ ${rub(res.money.p25)} ₽`)
    console.log(`   медиана:$${res.money.median}/мес  ≈ ${rub(res.money.median)} ₽`)
    console.log(`   p75:    $${res.money.p75}/мес  ≈ ${rub(res.money.p75)} ₽`)
    console.log(`   Достаточно данных (≥5): ${enough}`)
  } else {
    console.log('   Нет вакансий с зарплатой — медиану не показываем.')
  }

  // 6. Уровень и сила требования по топ-навыкам (ИИ).
  console.log(`\n⑤ ТОП-навыки (популярность за 180 дн.; цена за денежное окно):`)
  for (const s of res.skills) {
    let line = `   ${s.name}: ${Math.round(s.frequency * 100)}% (${s.count} вак.)`
    if (s.price && s.price.significant) line += `; цена +${Math.round(s.price.pct * 100)}%`
    else line += `; цена — мало данных`

    if (!noLevels) {
      const withSkill = clean.filter((v) => v.skills.includes(s.name))
      const results = await Promise.all(
        withSkill.map(async (v) => {
          try {
            return await extractSkillLevel({
              cacheKey: `${v.source}/${v.sourceId}::${s.name.toLowerCase()}`,
              skill: s.name,
              title: v.title,
              text: v.text,
            })
          } catch {
            return { level: null, strength: null, evidence: '' } as const
          }
        }),
      )
      const lvl = summarizeSkillLevel(s.name, results.map((r) => r.level))
      const str = summarizeRequirementStrength(s.name, results.map((r) => r.strength))
      if (lvl.typical) line += `; уровень «${levelName[lvl.typical]}» (${Math.round(lvl.typicalShare * 100)}%)`
      else line += `; уровень не набрал данных`
      if (str.typical) line += `; ${str.typical === 'required' ? 'обязательное' : 'желательное'}`
    }
    console.log(line)
  }
  if (!noLevels) flushSkillLevelCache()

  console.log('\nГотово. Это то, что посчитается из копилки и ляжет на сайт.\n')
}

main().catch((e) => {
  console.error('\n❌ Ошибка превью:', e)
  process.exit(1)
})
