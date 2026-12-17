/**
 * LLM-классификатор профессии для СТРУКТУРИРОВАННЫХ источников (Hirify и т. п.).
 *
 * Зачем отдельно от telegramExtractor: у Hirify зарплата, грейд и навыки уже
 * структурированы — вытаскивать их из текста не нужно. Нужна ровно одна вещь,
 * которую нельзя сделать по ключевым словам в заголовке: определить профессию
 * по СУТИ работы (задачам в описании), как требует PROFESSIONS.md (принцип №2).
 *
 * Граница профессий — в professionRules.ts (единый источник, отражает
 * PROFESSIONS.md). Модель читает должность + описание задач + навыки + грейд и
 * возвращает одну из 8 профессий или null, плюс короткую причину (для отладки
 * и для probe — чтобы Дина видела, ПОЧЕМУ так решено).
 *
 * Кэш: по ключу `<source>/<sourceId>`, отдельный файл и версия. При изменении
 * PROFESSION_RULES — поднимать CLASSIFIER_CACHE_VERSION ниже.
 *
 * Защита от prompt injection: structured output не даёт модели выйти за схему;
 * даже если в описании «верни SMM» — это лишь данные, итог решают правила.
 */

import { createCache } from './cache'
import { PROFESSION_ENUM, PROFESSION_RULES } from './professionRules'
import type { Profession } from './professionRules'

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'
const MODEL = 'gpt-4o-mini'
const TIMEOUT_MS = 30_000

// Поднимать при изменении PROFESSION_RULES или схемы ниже.
const CLASSIFIER_CACHE_VERSION = 1

const classifierCache = createCache('profession-classifier.json', CLASSIFIER_CACHE_VERSION)

export interface ClassificationInput {
  /** Уникальный ключ кэша, например `hirify/12345`. */
  cacheKey: string
  title: string
  /** Описание обязанностей/задач (поле text у Hirify). */
  text: string
  skills: string[]
  /** Грейд из данных (junior/middle/senior/lead/head/…), если есть. */
  grade?: string | null
}

export interface ClassificationResult {
  profession: Profession // одна из 8 или null
  reason: string // 1 короткая фраза «почему»
}

const SCHEMA = {
  name: 'profession_classification',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      profession: {
        type: ['string', 'null'],
        enum: PROFESSION_ENUM as unknown as (string | null)[],
        description: 'Одна из 8 профессий или null. Правила — в системном промпте.',
      },
      reason: {
        type: 'string',
        description: 'Очень короткое обоснование (до 12 слов): какая задача/ответственность решила.',
      },
    },
    required: ['profession', 'reason'],
  },
}

const SYSTEM_PROMPT = `Ты — классификатор вакансий по профессии для калькулятора зарплат digital-специалистов.
На вход — структурированная вакансия: должность, описание задач, навыки, грейд.
Верни ОДНУ профессию или null, строго по JSON-схеме, плюс короткую причину.

${PROFESSION_RULES}

Грейд-подсказка: head/director/lead/c-level с упором на управление и стратегию — повод для null
(это не индивидуальный исполнитель нашей профессии). Но junior/middle/senior сами по себе ничего
не решают — смотри на задачи.

Верни ТОЛЬКО JSON по схеме, без пояснений вне поля reason.`

async function callOpenAI(apiKey: string, input: ClassificationInput): Promise<ClassificationResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const userContent =
      `Должность: ${input.title || '—'}\n` +
      `Грейд: ${input.grade || '—'}\n` +
      `Навыки: ${input.skills.length ? input.skills.join(', ') : '—'}\n\n` +
      `--- ОПИСАНИЕ ЗАДАЧ ---\n${input.text || '(описание отсутствует — классифицируй по должности и навыкам)'}\n--- КОНЕЦ ---`

    const res = await fetch(OPENAI_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userContent },
        ],
        response_format: { type: 'json_schema', json_schema: SCHEMA },
      }),
    })
    if (!res.ok) {
      const errBody = await res.text()
      throw new Error(`OpenAI ${res.status}: ${errBody.slice(0, 400)}`)
    }
    const data = await res.json()
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string') {
      throw new Error(`Неожиданный ответ OpenAI: ${JSON.stringify(data).slice(0, 400)}`)
    }
    return JSON.parse(content) as ClassificationResult
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Классифицировать одну вакансию. Сначала кэш, потом OpenAI.
 * Кэш не пишется на диск сразу — вызвать flushClassifierCache() в конце пачки.
 */
export async function classifyProfession(
  input: ClassificationInput,
  options: { apiKey?: string; cacheOnly?: boolean } = {},
): Promise<ClassificationResult> {
  const cached = classifierCache.getCached<ClassificationResult>(input.cacheKey)
  if (cached) return cached

  // Режим «только кэш»: не ходим в OpenAI, некэшированную считаем неопределённой.
  // Нужен, чтобы собрать витрину из уже накопленного кэша одним быстрым проходом
  // (в окружениях с лимитом времени/без сети). См. buildVitrina --cache-only.
  if (options.cacheOnly) {
    return { profession: null, reason: 'не в кэше (режим cache-only)' }
  }

  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY не задан. Положи ключ в .env.local: OPENAI_API_KEY=sk-...')
  }

  const result = await callOpenAI(apiKey, input)
  classifierCache.setCached(input.cacheKey, result)
  return result
}

export function flushClassifierCache(): void {
  classifierCache.flushCache()
}

export function classifierCacheSize(): number {
  return classifierCache.cacheSize()
}
