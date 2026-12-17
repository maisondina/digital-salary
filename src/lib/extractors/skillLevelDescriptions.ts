/**
 * Описания уровней владения навыком — ПО РЕАЛЬНЫМ ТРЕБОВАНИЯМ ВАКАНСИЙ.
 *
 * Зачем (см. SKILLS.md, шаг 4): уровни нельзя брать «с потолка». Берём реальные
 * куски вакансий конкретной профессии, где упомянут навык, и ИИ формулирует, что
 * рынок ждёт на базовом / уверенном / экспертном уровне. Опора на текст вакансий
 * = это пересказ рынка, а не выдумка.
 *
 * Ключевые свойства (по требованиям Дины):
 *  - ПО ПРОФЕССИИ: английский у копирайтера ≠ английский у UX-редактора → ключ
 *    кэша включает профессию, описания разные;
 *  - ПРОСТОЙ ЯЗЫК: промпт запрещает канцелярит и субъективщину («умею доносить
 *    мысль»), требует конкретные действия; нарушения ловит npm run verify;
 *  - АВТООБНОВЛЕНИЕ: ключ кэша включает месяц (YYYY-MM) → раз в месяц описания
 *    пересчитываются по свежим вакансиям и следуют за рынком;
 *  - ЧЕСТНОСТЬ ПРИ МАЛЫХ ДАННЫХ: если навык упомянут меньше чем в MIN_SNIPPETS
 *    вакансиях — возвращаем provisional=true (показываем пометку «оценка
 *    предварительная»), описания при этом всё равно по тем немногим, что есть.
 */

import { createCache } from './cache'
import { callOpenAIStructured, currentModel } from './openaiFetch'

const CACHE_VERSION = 5
const descCache = createCache('skill-level-descriptions.json', CACHE_VERSION)

/** Меньше этого числа упоминаний навыка в профессии — описания «предварительные». */
export const MIN_SNIPPETS = 5
/** Сколько кусков вакансий максимум отдаём модели (длину каждого режем). */
const MAX_SNIPPETS = 8
const SNIPPET_LEN = 500

export interface LevelDescriptions {
  basic: string
  confident: string
  expert: string
  /** true — мало вакансий упомянули навык, описания ориентировочные. */
  provisional: boolean
}

const SCHEMA = {
  name: 'skill_level_descriptions',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      basic: { type: 'string', description: 'Базовый уровень: что человек умеет делать с навыком. Одна короткая фраза.' },
      confident: { type: 'string', description: 'Уверенный уровень: самостоятельная работа. Одна короткая фраза.' },
      expert: { type: 'string', description: 'Экспертный уровень: сложные задачи/ответственность. Одна короткая фраза.' },
    },
    required: ['basic', 'confident', 'expert'],
  },
}

const SYSTEM_PROMPT = `Ты пишешь описания трёх уровней владения навыком для калькулятора зарплат. Опираешься на РЕАЛЬНЫЕ требования из вакансий, которые тебе дают, — не выдумываешь.

На вход: профессия, навык и куски реальных вакансий этой профессии, где навык упоминается. Опиши, что человек умеет на каждом уровне ИМЕННО для этого навыка В ЭТОЙ профессии (один и тот же навык в разных профессиях требуется по-разному — учитывай профессию).

Три уровня (это шкала владения для человека, который УЖЕ работает с навыком, — не для новичка с улицы):
- "basic" (Базовый) — РАБОЧИЙ начальный уровень специалиста: простые задачи самостоятельно или с небольшой помощью. Это НЕ «почти не умею». Пример для английского: «читаю рабочие материалы и переписку, понимаю основное» — а НЕ «читаю со словарём» (это не уровень, его никто не отметит) и НЕ «свободно читаю профессиональные материалы» (это уже выше базового).
- "confident" (Уверенный) — самостоятельная уверенная работа по навыку без помощи.
- "expert" (Экспертный) — сложные/нестандартные задачи, ответственность за направление. Не приписывай лишнего: «обучаю команду» уместно не для каждого навыка — пиши то, что реально следует из вакансий.

ЖЁСТКИЕ требования к языку (иначе ответ забракуют):
- ОТ ПЕРВОГО ЛИЦА единственного числа, настоящее время: «Пишу…», «Запускаю…», «Понимаю…», «Монтирую…». Одинаково во всех трёх уровнях. НЕ от третьего лица («пишет»), не «могу».
- ТОЛЬКО ПО-РУССКИ. Никаких английских слов-вкраплений («engaging», «performance», «hard skills»). Исключение — устоявшиеся названия площадок и инструментов (Facebook Ads, Google Ads, Figma, Tilda, SEO, SMM) — их можно.
- Простой, человеческий язык, как в карьерном гайде. БЕЗ канцелярита.
- Конкретные ДЕЙСТВИЯ и результаты, а не субъективные общие фразы. ЗАПРЕЩЕНЫ размытые формулировки вроде «умею доносить мысль», «удерживаю внимание», «задаю стандарты», «работаю со смыслами» — вместо них конкретика.
- Каждое описание — одна фраза до ~14 слов. Три уровня заметно различаются по сложности.
- Не выдумывай инструменты и бренды, которых нет в вакансиях.
- НЕ используй жаргонные коды уровней (CEFR: A1, A2, B1, B2, C1, C2).
- НЕ указывай конкретные числа и узкие специфические детали: суммы и бюджеты ($1000/день, тысячи рублей), количество лет опыта, проценты, названия отдельных мелких инструментов из одной вакансии. Описывай умение ОБЩО и представительно для рынка, а не по одной вакансии. Чем меньше данных — тем общее формулировка.
- Опирайся на то, что реально написано в кусках вакансий. Если по навыку в текстах мало конкретики — дай скромные, реалистичные формулировки общего рынка, но без выдумок.

Верни ТОЛЬКО JSON по схеме.`

function monthBucket(now = Date.now()): string {
  const d = new Date(now)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Латиница, которую в описаниях ПУСКАЕМ (площадки/инструменты). Должна совпадать с verify. */
const ALLOW_LATIN = new Set([
  'facebook', 'google', 'ads', 'adwords', 'instagram', 'meta', 'vk', 'tilda', 'figma', 'canva',
  'seo', 'smm', 'telegram', 'tiktok', 'youtube', 'reels', 'stories', 'email', 'crm', 'api',
  'html', 'css', 'gost', 'ux', 'ui', 'pr',
])

/** Английские слова-вкрапления (3+ буквы) вне белого списка. */
function latinOffenders(d: { basic: string; confident: string; expert: string }): string[] {
  const text = `${d.basic} ${d.confident} ${d.expert}`.toLowerCase()
  return [...new Set((text.match(/[a-z]{3,}/g) || []).filter((w) => !ALLOW_LATIN.has(w)))]
}

async function callOpenAI(apiKey: string, profession: string, skill: string, snippets: string[]): Promise<LevelDescriptions> {
  const body =
    `Профессия: ${profession}\n` +
    `Навык: ${skill}\n\n` +
    `Куски реальных вакансий (что требуют):\n` +
    snippets.map((s, i) => `${i + 1}. ${s}`).join('\n')

  let content = await callOpenAIStructured({ apiKey, system: SYSTEM_PROMPT, user: body, schema: SCHEMA })
  let p = JSON.parse(content) as Omit<LevelDescriptions, 'provisional'>

  // Самокоррекция: если проскочили английские слова — переписываем по-русски (до 2 попыток).
  for (let attempt = 0; attempt < 2; attempt++) {
    const bad = latinOffenders(p)
    if (bad.length === 0) break
    const fix =
      body +
      `\n\nВ прошлом варианте были английские слова: ${bad.join(', ')}. ` +
      `Перепиши ВСЕ три описания заново ПО-РУССКИ, заменив эти слова русскими (например «engaging»→«вовлекающие», «driven»→«на основе»). Только JSON.`
    content = await callOpenAIStructured({ apiKey, system: SYSTEM_PROMPT, user: fix, schema: SCHEMA })
    p = JSON.parse(content) as Omit<LevelDescriptions, 'provisional'>
  }
  return { ...p, provisional: false }
}

/**
 * Получить описания уровней навыка для профессии по реальным вакансиям.
 * @param snippets куски текстов вакансий (этой профессии), где навык встречается.
 */
export async function getLevelDescriptions(
  profession: string,
  skill: string,
  snippets: string[],
  options: { apiKey?: string; cacheOnly?: boolean; now?: number } = {},
): Promise<LevelDescriptions | null> {
  const provisional = snippets.length < MIN_SNIPPETS
  const key = `${currentModel()}::${monthBucket(options.now)}::${profession}::${skill.toLowerCase()}`
  const cached = descCache.getCached<LevelDescriptions>(key)
  if (cached) return { ...cached, provisional }

  if (options.cacheOnly) return null

  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('OPENAI_API_KEY не задан (нужен для описаний уровней).')

  const trimmed = snippets.slice(0, MAX_SNIPPETS).map((s) => s.replace(/\s+/g, ' ').trim().slice(0, SNIPPET_LEN)).filter(Boolean)
  const fallback = trimmed.length > 0 ? trimmed : ['(в вакансиях нет подробных требований по этому навыку)']
  const result = await callOpenAI(apiKey, profession, skill, fallback)
  descCache.setCached(key, result)
  return { ...result, provisional }
}

export function flushLevelDescriptionsCache(): void {
  descCache.flushCache()
}
