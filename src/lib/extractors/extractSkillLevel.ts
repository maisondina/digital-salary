/**
 * Извлечение требуемого УРОВНЯ владения навыком из текста вакансии.
 *
 * ── Идея (и почему это честно) ─────────────────────────────────────────
 * Звёзды у навыка ориентируются на рынок: для каждого навыка показываем,
 * какой уровень владения работодатели обычно ждут. Уровень берём из текста
 * вакансии — но не выдумываем.
 *
 * ИИ читает вакансию и для КОНКРЕТНОГО навыка определяет требуемый уровень:
 *   - basic     — нужны основы/понимание: «базовые знания», «уметь
 *                 пользоваться», «понимать, как не сломать макет в Figma»;
 *   - confident — уверенная самостоятельная работа: «уверенное владение»,
 *                 «самостоятельно ведёт», «опыт 1–3 года»;
 *   - expert    — глубокая экспертиза/ответственность за направление:
 *                 «экспертный уровень», «выстраивает с нуля», «опыт 5+ лет».
 *   - null      — навык упомянут, но НИ ОДНОГО сигнала о глубине нет
 *                 (просто пункт в списке). Тогда уровень не приписываем.
 *
 * Важно: уровень определяем по явным словам И по контексту (что именно
 * просят делать с навыком). Контекст — допустимый сигнал, но если сигнала
 * нет совсем — честный ответ «не указано», а не догадка.
 *
 * В интерфейсе формулируем как наблюдение по рынку: «по этому навыку обычно
 * ждут уверенный уровень», а не «эта вакансия требует».
 *
 * Кэш по ключу `<source>/<sourceId>::<skillKey>` — один навык в одной
 * вакансии обрабатываем один раз. Стиль повторяет classifyProfession.
 *
 * См. METHODOLOGY.md → «Уровни навыка по грейдам/рынку».
 */

import { createCache } from './cache'
import { callOpenAIStructured, currentModel } from './openaiFetch'

/** Поднимать при изменении промпта/схемы ниже. */
// 1→2 (30 мая): ужесточение — уровень только по фразе ИМЕННО про этот навык.
// 2→3 (30 мая): добавлена «сила требования» (обязательно / желательно).
// 3→4 (30 мая): знание ОТРАСЛИ (крипта, финансы) ≠ уровень навыка → не сигнал.
// 4→5 (30 мая): жёсткая защёлка skill_referenced — уровень засчитываем, только
// если ИИ подтвердил, что в тексте упомянут САМ навык (а не отрасль/другое).
const LEVEL_CACHE_VERSION = 5

const levelCache = createCache('skill-level.json', LEVEL_CACHE_VERSION)

export type SkillLevel = 'basic' | 'confident' | 'expert'

/** Сила требования: обязательный навык или желательный (бонус). */
export type RequirementStrength = 'required' | 'nice_to_have'

export interface LevelExtraction {
  /** Требуемый уровень или null, если в тексте нет сигнала о глубине. */
  level: SkillLevel | null
  /** Сила требования: required/nice_to_have или null, если не ясно. */
  strength: RequirementStrength | null
  /** Короткая зацепка из текста — почему так решено (для отладки и подсказок). */
  evidence: string
}

export interface LevelInput {
  /** Ключ кэша, например `hirify/12345::seo`. */
  cacheKey: string
  /** Каноническое имя навыка (то, по чему ищем требования в тексте). */
  skill: string
  title: string
  text: string
}

const SCHEMA = {
  name: 'skill_level',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      skill_referenced: {
        type: 'boolean',
        description:
          'true ТОЛЬКО если в тексте упомянут сам навык или работа с ним. Знание отрасли/предметной области или другие навыки — это false.',
      },
      level: {
        type: ['string', 'null'],
        enum: ['basic', 'confident', 'expert', null] as (string | null)[],
        description: 'Требуемый уровень владения навыком: basic/confident/expert или null, если сигнала нет.',
      },
      strength: {
        type: ['string', 'null'],
        enum: ['required', 'nice_to_have', null] as (string | null)[],
        description: 'Сила требования по навыку: required (обязательно) / nice_to_have (желательно) или null.',
      },
      evidence: {
        type: 'string',
        description: 'Короткая зацепка из текста (до 12 слов), по которой определён уровень/сила. Пусто, если оба null.',
      },
    },
    required: ['skill_referenced', 'level', 'strength', 'evidence'],
  },
}

const SYSTEM_PROMPT = `Ты определяешь, какой УРОВЕНЬ владения конкретным навыком ждёт работодатель в вакансии.
На вход — название навыка и текст вакансии. Найди в тексте всё, что касается ЭТОГО навыка, и определи уровень.

Уровни:
- "basic" — нужны основы/понимание. Сигналы: «базовые знания», «начальный уровень», «уметь пользоваться», «понимать основы», «знакомство с…», «понимать, как не сломать…», «будет плюсом / приветствуется».
- "confident" — уверенная самостоятельная работа. Сигналы: «уверенное владение», «самостоятельно ведёт/делает», «хороший уровень», «опыт 1–3 года именно с этим».
- "expert" — глубокая экспертиза и ответственность за направление. Сигналы: «экспертный/продвинутый уровень», «выстраивает с нуля», «глубокое понимание», «опыт 5+ лет», «отвечает за стратегию по этому».

Правила (СТРОГО — от этого зависит достоверность):
- Сигнал должен относиться ИМЕННО к этому навыку. Уровень ставь, только если в тексте есть фраза про сам навык или про то, что с ним нужно делать.
- НЕ используй как сигнал: общий опыт по вакансии («опыт от 1 года» без привязки к навыку), требования к другим навыкам, описание компании/отрасли, посторонние фразы. Если рядом с навыком таких слов нет — верни level=null.
- ВАЖНО: знание ПРЕДМЕТНОЙ ОБЛАСТИ/ОТРАСЛИ (например «знает рынок крипты», «разбирается в финансах», «опыт в фэшн») — это НЕ уровень владения навыком. Для навыка вроде SEO такая фраза сигналом не является — верни level=null, если про сам SEO ничего не сказано.
- Определяй уровень по явным словам И по контексту задач именно с этим навыком (глубина задачи выдаёт уровень, даже если слово «уровень» не написано).
- evidence — ДОСЛОВНАЯ короткая фраза из текста, которая относится к этому навыку и объясняет уровень. Если такой фразы нет — верни level=null и пустой evidence. Проверь себя: если в evidence не упомянут навык или работа с ним — значит сигнала не было, ставь null.

Отдельно определи СИЛУ требования по этому навыку (это не то же, что уровень — навык может быть обязательным без указания глубины):
- "required" — обязательное требование: «требуется», «обязательно», «необходимо», навык в списке обязательных требований.
- "nice_to_have" — желательное/бонус: «будет плюсом», «приветствуется», «желательно», «как преимущество».
- null — из текста не ясно.

Сначала честно ответь в поле skill_referenced: упомянут ли в тексте САМ навык или работа с ним (true), или его в тексте по сути нет, а есть лишь отрасль/другие навыки (false). Если false — level и strength всё равно ставь null.

Верни ТОЛЬКО JSON по схеме.`

async function callOpenAI(apiKey: string, input: LevelInput): Promise<LevelExtraction> {
  const userContent =
    `Навык: ${input.skill}\n` +
    `Должность: ${input.title || '—'}\n\n` +
    `--- ТЕКСТ ВАКАНСИИ ---\n${input.text || '(текста нет)'}\n--- КОНЕЦ ---`
  const content = await callOpenAIStructured({
    apiKey,
    system: SYSTEM_PROMPT,
    user: userContent,
    schema: SCHEMA,
  })
  const parsed = JSON.parse(content) as LevelExtraction & { skill_referenced?: boolean }
  // Жёсткая защёлка: нет упоминания самого навыка → не засчитываем ни уровень,
  // ни силу требования (даже если модель что-то предложила).
  if (parsed.skill_referenced === false) {
    return { level: null, strength: null, evidence: '' }
  }
  return { level: parsed.level, strength: parsed.strength, evidence: parsed.evidence }
}

/** Определить уровень навыка в одной вакансии. Сначала кэш, потом OpenAI. */
export async function extractSkillLevel(
  input: LevelInput,
  options: { apiKey?: string } = {},
): Promise<LevelExtraction> {
  // Модель — часть ключа: смена модели даёт свежий расчёт, старые не теряются.
  const key = `${currentModel()}::${input.cacheKey}`
  const cached = levelCache.getCached<LevelExtraction>(key)
  if (cached) return cached

  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY не задан. Положи ключ в .env.local: OPENAI_API_KEY=sk-...')
  }
  const result = await callOpenAI(apiKey, input)
  levelCache.setCached(key, result)
  return result
}

export function flushSkillLevelCache(): void {
  levelCache.flushCache()
}
export function skillLevelCacheSize(): number {
  return levelCache.cacheSize()
}

// ============================================================
// АГРЕГАЦИЯ ПО НАВЫКУ (чистая, тестируемая — без сети)
// ============================================================

/** Минимум вакансий с УКАЗАННЫМ уровнем, чтобы показать типичный уровень. */
export const LEVEL_MIN_STATED = 3

export interface SkillLevelSummary {
  skill: string
  /** Сколько вакансий упомянули навык. */
  total: number
  /** Сколько из них дали сигнал об уровне (level != null). */
  stated: number
  /** Сколько вакансий на каждый уровень. */
  distribution: Record<SkillLevel, number>
  /** Типичный (самый частый) уровень — null, если stated < LEVEL_MIN_STATED. */
  typical: SkillLevel | null
  /** Доля типичного уровня среди тех, где уровень указан (0..1). */
  typicalShare: number
}

const LEVEL_ORDER: SkillLevel[] = ['basic', 'confident', 'expert']

/**
 * Свести уровни по одному навыку. На вход — уровни этого навыка по всем
 * вакансиям, где он встретился (включая null = «не указан»).
 */
export function summarizeSkillLevel(
  skill: string,
  levels: Array<SkillLevel | null>,
  minStated = LEVEL_MIN_STATED,
): SkillLevelSummary {
  const distribution: Record<SkillLevel, number> = { basic: 0, confident: 0, expert: 0 }
  let stated = 0
  for (const lv of levels) {
    if (lv) {
      distribution[lv]++
      stated++
    }
  }
  let typical: SkillLevel | null = null
  let typicalShare = 0
  if (stated >= minStated) {
    // Самый частый уровень; при равенстве берём более высокий (надёжнее не
    // занизить ожидание рынка). Идём по порядку basic→confident→expert и
    // выбираем «не меньше» текущего максимума.
    let best = 0
    for (const lv of LEVEL_ORDER) {
      if (distribution[lv] >= best) {
        best = distribution[lv]
        typical = lv
      }
    }
    typicalShare = best / stated
  }
  return { skill, total: levels.length, stated, distribution, typical, typicalShare }
}

export interface SkillStrengthSummary {
  skill: string
  total: number
  /** Сколько вакансий дали сигнал силы (required/nice_to_have). */
  stated: number
  required: number
  niceToHave: number
  /** Преобладающая сила — null, если сигналов < minStated. */
  typical: RequirementStrength | null
  /** Доля преобладающей силы среди тех, где она указана (0..1). */
  typicalShare: number
}

/** Свести силу требования по навыку (по всем вакансиям, где он встретился). */
export function summarizeRequirementStrength(
  skill: string,
  strengths: Array<RequirementStrength | null>,
  minStated = LEVEL_MIN_STATED,
): SkillStrengthSummary {
  let required = 0
  let niceToHave = 0
  for (const s of strengths) {
    if (s === 'required') required++
    else if (s === 'nice_to_have') niceToHave++
  }
  const stated = required + niceToHave
  let typical: RequirementStrength | null = null
  let typicalShare = 0
  if (stated >= minStated) {
    typical = required >= niceToHave ? 'required' : 'nice_to_have'
    typicalShare = Math.max(required, niceToHave) / stated
  }
  return { skill, total: strengths.length, stated, required, niceToHave, typical, typicalShare }
}
