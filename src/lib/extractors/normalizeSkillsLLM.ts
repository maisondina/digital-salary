/**
 * ИИ-нормализатор навыков. Дочищает то, что не покрыл словарь-сид в
 * `skillRanking.ts`: проходит по уникальным тегам и для каждого решает,
 * ЧТО это и КАК называть.
 *
 * Зачем ИИ, а не только словарь: рынок постоянно рождает новые теги
 * («AI-агенты», «MCP», «Reels-монтаж»), синонимы и отраслевые ярлыки. Вручную
 * вести полный словарь — это «зашито», от чего мы ушли. ИИ обобщает: для
 * каждого тега выдаёт вердикт.
 *
 *   - 'skill'    — настоящий профессиональный навык/инструмент. Возвращает
 *                  каноническое РУССКОЕ имя (так синонимы склеиваются: «smm» и
 *                  «social media marketing» оба → «SMM»).
 *   - 'industry' — отрасль/домен компании (crypto, fashion, fintech). Это про
 *                  нишу работодателя, а не про умение соискателя — не показываем.
 *   - 'noise'    — мусор: язык рынка («русский»), формат («удалёнка»),
 *                  общие слова («коммуникабельность») — не показываем.
 *
 * Вердикт перекрывает словарь-сид (ИИ — авторитет, сид — быстрый старт).
 * Кэш по нормализованному тегу (`skillKey`): тег неизменен → платим один раз.
 * Работает на уровне ТЕГА (а не вакансии), поэтому вызовов немного — десятки.
 *
 * См. METHODOLOGY.md → «Извлечение навыков»; стиль повторяет classifyProfession.
 */

import { createCache } from './cache'
import { callOpenAIStructured, currentModel } from './openaiFetch'
import { skillKey, type SkillVerdict, type SkillKind, type SkillOverride } from '../calc/skillRanking'

/** Поднимать при изменении промпта/схемы ниже. */
// 1→2 (30 мая): консистентные рыночные названия (Контент-менеджмент, а не
// «Управление контентом»); сверх-общие зонтики («маркетинг») → noise.
const NORMALIZER_CACHE_VERSION = 2

const normalizerCache = createCache('skill-normalizer.json', NORMALIZER_CACHE_VERSION)

const SCHEMA = {
  name: 'skill_verdict',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      kind: {
        type: 'string',
        enum: ['skill', 'industry', 'noise'] as SkillKind[],
        description: 'skill — настоящий навык; industry — отрасль/домен; noise — мусор.',
      },
      display: {
        type: ['string', 'null'],
        description:
          'Если kind=skill — каноническое РУССКОЕ название навыка (синонимы сводятся к одному). Иначе null.',
      },
    },
    required: ['kind', 'display'],
  },
}

const SYSTEM_PROMPT = `Ты нормализуешь теги навыков для калькулятора зарплат digital-специалистов (копирайтеры, редакторы, маркетологи, SMM, таргет, SEO).
На вход — один тег (слово или фраза, рус/англ). Верни строго по JSON-схеме: тип тега и каноническое имя.

Категории:
- "skill" — конкретное профессиональное умение или инструмент: «SEO», «Email-маркетинг», «Figma», «Тексты для лендингов», «Английский язык», «Работа с ИИ», «Контент-стратегия». Для него верни display — короткое каноническое РУССКОЕ название (англоязычные сводим к принятому русскому/латинскому виду: «social media marketing» → «SMM», «search engine optimization» → «SEO», «copywriting» → «Копирайтинг», «content management» → «Контент-менеджмент»). Синонимы должны давать ОДНО и то же display.
- "industry" — отрасль или ниша компании, а не умение человека: «crypto», «fashion», «fintech», «gamedev», «медицина», «недвижимость», «автомобили», «b2b» как обозначение рынка. display = null.
- "noise" — не несёт смысла как конкретный навык: язык рынка («русский язык», «russian»), формат работы («удалёнка», «remote», «фуллтайм»), общие личные качества («коммуникабельность», «ответственность», «стрессоустойчивость»), название города/страны, А ТАКЖЕ сверх-общие зонтичные слова, под которые нельзя написать осмысленную подсказку по уровню владения: «маркетинг», «digital», «реклама» (без уточнения), «менеджмент» вообще. display = null.

Правила для display:
- Коротко, как пишут в резюме: «SEO», а не «поисковая оптимизация сайтов под Яндекс и Google».
- На русском, кроме устоявшихся латинских аббревиатур и названий инструментов (SEO, SMM, Figma, Tilda, Google Ads).
- Используй ПРИНЯТЫЕ на рынке термины: «Контент-менеджмент» (не «Управление контентом»), «Контент-маркетинг», «Создание контента» — это три РАЗНЫХ навыка, не путай и не сливай между собой.
- Единообразно: один и тот же навык в разных формулировках — одно и то же display при каждом вызове.

Верни ТОЛЬКО JSON по схеме.`

async function callOpenAI(apiKey: string, tag: string): Promise<SkillVerdict> {
  const content = await callOpenAIStructured({
    apiKey,
    system: SYSTEM_PROMPT,
    user: `Тег: ${tag}`,
    schema: SCHEMA,
  })
  const parsed = JSON.parse(content) as SkillVerdict
  // Подстраховка: если skill без display — считаем шумом, чтобы не показать пустое.
  if (parsed.kind === 'skill' && (!parsed.display || !parsed.display.trim())) {
    return { kind: 'noise', display: null }
  }
  return parsed
}

/** Нормализовать один тег. Сначала кэш, потом OpenAI. Ключ кэша — `skillKey`. */
export async function normalizeSkillTag(
  tag: string,
  options: { apiKey?: string; cacheOnly?: boolean } = {},
): Promise<SkillVerdict> {
  // Модель — часть ключа: смена модели даёт свежий расчёт, старые не теряются.
  const key = `${currentModel()}::${skillKey(tag)}`
  const cached = normalizerCache.getCached<SkillVerdict>(key)
  if (cached) return cached

  // Режим «только кэш»: некэшированный тег пропускаем (бросаем) — вызывающий
  // его проигнорирует, и навык канонизируется словарём-сидом из skillRanking.
  if (options.cacheOnly) {
    throw new Error('cache-only: тег не в кэше')
  }

  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY не задан. Положи ключ в .env.local: OPENAI_API_KEY=sk-...')
  }
  const verdict = await callOpenAI(apiKey, tag)
  normalizerCache.setCached(key, verdict)
  return verdict
}

/**
 * Нормализовать пачку тегов параллельно (пул) и собрать карту вердиктов
 * `skillKey → SkillVerdict` — её можно передать в rankSkills/cleanVacancySkills
 * как `override`. Ошибочные теги пропускаем (останется поведение словаря-сида).
 */
export async function buildSkillOverride(
  tags: string[],
  options: { apiKey?: string; concurrency?: number } = {},
): Promise<{ override: SkillOverride; errors: number }> {
  const override: SkillOverride = new Map()
  let errors = 0
  const unique = [...new Set(tags.map(skillKey))].filter(Boolean)
  const concurrency = options.concurrency ?? 5

  let idx = 0
  async function worker() {
    while (idx < unique.length) {
      const i = idx++
      const tag = unique[i]
      try {
        override.set(tag, await normalizeSkillTag(tag, options))
      } catch {
        errors++
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  return { override, errors }
}

export function flushSkillNormalizerCache(): void {
  normalizerCache.flushCache()
}
export function skillNormalizerCacheSize(): number {
  return normalizerCache.cacheSize()
}
