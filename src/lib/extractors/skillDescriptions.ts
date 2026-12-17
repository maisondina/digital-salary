/**
 * Живые описания уровней владения навыком — шаг 4 механизма (см. SKILLS.md).
 *
 * Зачем: звёзды Базовый/Уверенный/Экспертный должны нести понятное описание
 * «что человек на этом уровне реально умеет с этим навыком», как в первой
 * версии сайта («Могу написать простую инструкцию» → «Пишу документацию к
 * продуктам, API» → «Выстраиваю системы документации с нуля»). Не шаблон
 * «знаю основы навыка X», а конкретика по сути навыка.
 *
 * Делает ИИ: на вход — название навыка (+ профессия для контекста), на выход —
 * три описания. Один вызов на навык, кэш по навыку (имя неизменно → платим раз).
 * Это ОПИСАНИЯ-ОРИЕНТИРЫ (что значит уровень), а не цифры — цифры (надбавку)
 * считает регрессия отдельно и честно.
 *
 * Стиль повторяет classifyProfession / extractSkillLevel.
 */

import { createCache } from './cache'
import { callOpenAIStructured, currentModel } from './openaiFetch'

/** Поднимать при изменении промпта/схемы. */
const DESC_CACHE_VERSION = 1

const descCache = createCache('skill-descriptions.json', DESC_CACHE_VERSION)

export interface SkillDescriptions {
  basic: string
  confident: string
  expert: string
}

const SCHEMA = {
  name: 'skill_level_descriptions',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      basic: {
        type: 'string',
        description: 'Что человек УМЕЕТ на базовом уровне владения этим навыком. 1 фраза, конкретно, от первого лица или нейтрально.',
      },
      confident: {
        type: 'string',
        description: 'Что умеет на уверенном уровне (самостоятельная работа). 1 фраза, конкретно.',
      },
      expert: {
        type: 'string',
        description: 'Что умеет на экспертном уровне (ответственность за направление, сложные задачи). 1 фраза, конкретно.',
      },
    },
    required: ['basic', 'confident', 'expert'],
  },
}

const SYSTEM_PROMPT = `Ты пишешь короткие описания трёх уровней владения профессиональным навыком для калькулятора зарплат digital-специалистов (копирайтеры, редакторы, маркетологи, SMM, таргет, SEO).

На вход — название навыка и профессия. Опиши, ЧТО человек реально умеет делать с этим навыком на каждом из трёх уровней:
- "basic" (Базовый) — начальный уровень: понимает основы, делает простые задачи под присмотром/по образцу.
- "confident" (Уверенный) — работает самостоятельно: ведёт типовые задачи по навыку без помощи.
- "expert" (Экспертный) — глубокая экспертиза: выстраивает процессы с нуля, отвечает за направление, решает сложные/нестандартные задачи.

Требования к описаниям:
- Каждое — ОДНА короткая фраза (до ~14 слов), конкретно про ЭТОТ навык, а не общие слова.
- По-русски, живым человеческим языком, как в карьерном гайде. Без канцелярита и без шаблона «знаю основы навыка X».
- Описывай ДЕЙСТВИЯ и результаты («Настраиваю рекламные кампании и слежу за окупаемостью»), а не «знаю/умею вообще».
- Уровни должны заметно отличаться по сложности и ответственности.
- Учитывай профессию для контекста (один и тот же навык у редактора и у таргетолога описывается под их задачи).

Пример для навыка «Аналитика» (профессия Копирайтер):
- basic: «Понимаю базовые метрики: просмотры, клики, конверсия; читаю отчёт в Яндекс.Метрике»
- confident: «Анализирую эффективность текстов по метрикам, строю и проверяю гипотезы»
- expert: «Принимаю решения на данных: настраиваю цели и воронки, веду A/B-тесты контента»

Верни ТОЛЬКО JSON по схеме.`

async function callOpenAI(apiKey: string, skill: string, profession: string): Promise<SkillDescriptions> {
  const content = await callOpenAIStructured({
    apiKey,
    system: SYSTEM_PROMPT,
    user: `Навык: ${skill}\nПрофессия: ${profession}`,
    schema: SCHEMA,
  })
  return JSON.parse(content) as SkillDescriptions
}

/** Получить описания уровней для навыка. Сначала кэш, потом OpenAI. */
export async function getSkillDescriptions(
  skill: string,
  profession: string,
  options: { apiKey?: string; cacheOnly?: boolean } = {},
): Promise<SkillDescriptions | null> {
  // Профессия в ключе: один навык у разных профессий описывается под их задачи.
  const key = `${currentModel()}::${profession}::${skill.toLowerCase()}`
  const cached = descCache.getCached<SkillDescriptions>(key)
  if (cached) return cached

  if (options.cacheOnly) return null // нет в кэше — подпишем generic-фоллбэком снаружи

  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY не задан. Положи ключ в .env.local: OPENAI_API_KEY=sk-...')
  }
  const result = await callOpenAI(apiKey, skill, profession)
  descCache.setCached(key, result)
  return result
}

export function flushSkillDescriptionsCache(): void {
  descCache.flushCache()
}
export function skillDescriptionsCacheSize(): number {
  return descCache.cacheSize()
}
