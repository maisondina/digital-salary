/**
 * Отбор и сортировка навыков по популярности — для топ-N на лендинге.
 *
 * ── Зачем отдельный модуль ─────────────────────────────────────────────
 * Сырые теги навыков из источника нельзя показывать как есть: рейтинг врёт
 * по трём причинам, и каждую надо обработать ДО подсчёта частоты.
 *
 *   1. МУСОР. В тегах попадается то, что навыком не является:
 *      - язык рынка («russian») — он есть почти у каждой вакансии;
 *      - мета-теги формата («freelance», «remote», «fulltime»);
 *      - название самой профессии («copywriting» у копирайтера — это работа,
 *        а не отличительный навык).
 *      Иностранные языки (английский) — НЕ мусор, это реальный навык.
 *
 *   2. СИНОНИМЫ. «smm» и «social media marketing», «seo» и «поисковая
 *      оптимизация», «Tilda» и «конструкторы сайтов» — одно и то же. Если не
 *      склеить, счётчик дробится и навык несправедливо падает в рейтинге.
 *
 *   3. ЯЗЫК ПОКАЗА. Теги приходят вперемешку (англ/рус). Для лендинга нужно
 *      единое русское название («SEO», «Работа с ИИ», «Email-маркетинг»).
 *
 * Этот модуль решает (1)–(3) детерминированно по словарям-сидам. Словари
 * пополняются ИИ-«склейщиком» при периодической пересборке (отдельный шаг),
 * но базовый набор задан здесь, чтобы рейтинг был осмысленным сразу.
 *
 * Популярность (как часто навык встречается) и цена навыка (надбавка из
 * регрессии) — РАЗНЫЕ оси. Здесь — только популярность и отбор.
 *
 * См. METHODOLOGY.md → «Извлечение навыков».
 */

import type { RawVacancy } from '../sources/types'

/** Нормализация для СРАВНЕНИЯ (не для показа): нижний регистр, схлопнуть
 *  пробелы/дефисы/точки, убрать края. «UX-writing» и «ux writing» совпадут. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[._/]+/g, ' ')
    .replace(/[-\s]+/g, ' ')
    .trim()
}

/** Ключ навыка для словарей и кэша (нормализованная форма). */
export function skillKey(s: string): string {
  return norm(s)
}

/**
 * Вердикт ИИ-нормализатора по одному тегу: что это и как называть.
 *   - 'skill'    — настоящий навык; `display` — русское каноническое имя;
 *   - 'industry' — отрасль/домен компании (crypto, fashion) — не показываем;
 *   - 'noise'    — мусор (язык рынка, мета-теги) — не показываем.
 * Перекрывает словарь-сид: ИИ — авторитет, сид — быстрый кэш на старте.
 */
export type SkillKind = 'skill' | 'industry' | 'noise'
export interface SkillVerdict {
  kind: SkillKind
  display: string | null
}
/** Карта вердиктов: ключ — `skillKey(tag)`. */
export type SkillOverride = Map<string, SkillVerdict>

/**
 * Глобальный стоп-лист: это НЕ навыки. Сравнение по нормализованной форме.
 * Язык рынка (русский) — шум; иностранные языки сюда НЕ кладём.
 */
const STOP_SKILLS_RAW = [
  'russian', 'русский', 'русский язык',
  'freelance', 'фриланс',
  'remote', 'удаленка', 'удаленная работа',
  'fulltime', 'full time', 'полная занятость',
  'part time', 'parttime', 'частичная занятость',
  'office', 'офис',
  'коммуникабельность', 'communication',
  // Отрасли/домены компании — это НЕ навыки соискателя, а ниша работодателя.
  // (Полный разбор «навык / отрасль / синоним» делает ИИ-нормализатор; здесь
  //  отсекаем самые частые очевидные домены сразу.)
  'crypto', 'cryptocurrency', 'крипта', 'криптовалюта',
  'fashion', 'мода',
  'fintech', 'финтех',
  'gamedev', 'геймдев',
  'edtech', 'эдтех',
  'healthtech', 'медтех',
  // Метрики и аббревиатуры эффективности — это НЕ навык соискателя, а то, что
  // он оптимизирует. Сами по себе («ROI», «CPA») в список навыков не идут.
  'roi', 'roas', 'romi', 'cpa', 'cpc', 'cpm', 'ctr', 'cpl', 'cr', 'drr', 'дрр', 'ддр',
  // Прочий частый шум из тегов.
  'news', 'новости', 'b2b', 'b2c', 'kpi', 'отчетность', 'отчётность',
]
const STOP_SKILLS = new Set(STOP_SKILLS_RAW.map(norm))

/**
 * Навык = сама профессия → не показываем (он есть почти везде и ничего не
 * различает). По каждой профессии свой список самоназваний.
 */
const PROFESSION_SELF_RAW: Record<string, string[]> = {
  // «Создание контента» для копирайтера — это его работа, а не отличительный
  // навык (как и «копирайтинг»), поэтому в самоназвания.
  'Копирайтер': ['copywriting', 'копирайтинг', 'копирайтер', 'copywriter', 'копирайт', 'content creation', 'создание контента', 'контент'],
  'Редактор': ['editing', 'редактирование', 'редактура', 'editor', 'редактор'],
  'UX-редактор': ['ux writing', 'ux-редактура', 'ux редактура', 'ux writer', 'ux редактор'],
  'Контент-маркетолог': ['content marketing', 'контент-маркетинг', 'контент маркетинг'],
  'Технический писатель': ['technical writing', 'техническое писательство', 'technical writer', 'техпис'],
  'SMM-специалист': ['smm', 'смм', 'social media marketing', 'social media'],
  'Таргетолог': ['targeting', 'таргетированная реклама', 'таргет', 'targeted advertising'],
  'SEO-специалист': ['seo', 'сео', 'поисковая оптимизация', 'search engine optimization'],
}
const PROFESSION_SELF: Record<string, Set<string>> = Object.fromEntries(
  Object.entries(PROFESSION_SELF_RAW).map(([prof, list]) => [prof, new Set(list.map(norm))]),
)

/**
 * Сид синонимов: канонические русские названия и их варианты (рус/англ).
 * Расширяется ИИ-склейщиком при пересборке. Любой вариант → каноническое имя.
 */
const SYNONYM_GROUPS: Array<{ canonical: string; variants: string[] }> = [
  { canonical: 'SEO', variants: ['seo', 'сео', 'search engine optimization', 'поисковая оптимизация', 'seo optimization'] },
  { canonical: 'SMM', variants: ['smm', 'смм', 'social media marketing', 'social media'] },
  { canonical: 'Email-маркетинг', variants: ['email marketing', 'email-маркетинг', 'имейл-маркетинг', 'рассылки', 'newsletter'] },
  { canonical: 'Работа с ИИ', variants: ['ai', 'artificial intelligence', 'нейросети', 'нейросеть', 'chatgpt', 'gpt', 'ии'] },
  { canonical: 'Контент-маркетинг', variants: ['content marketing', 'контент-маркетинг', 'контент маркетинг'] },
  { canonical: 'Контент-стратегия', variants: ['content strategy', 'контент-стратегия', 'контент стратегия'] },
  { canonical: 'Создание контента', variants: ['content creation', 'создание контента', 'контент'] },
  { canonical: 'Контент-менеджмент', variants: ['content management', 'контент-менеджмент', 'управление контентом'] },
  { canonical: 'Английский язык', variants: ['english', 'английский', 'английский язык'] },
  { canonical: 'Tilda', variants: ['tilda', 'тильда'] },
  { canonical: 'Конструкторы сайтов', variants: ['конструкторы сайтов', 'website builders', 'no-code'] },
  { canonical: 'Таргетированная реклама', variants: ['targeted advertising', 'таргетированная реклама', 'targeting'] },
  { canonical: 'Контекстная реклама', variants: ['контекстная реклама', 'контекст', 'ppc'] },
  { canonical: 'Перформанс-маркетинг', variants: ['performance marketing', 'performance-маркетинг', 'перформанс-маркетинг', 'перформанс маркетинг', 'performance'] },
  { canonical: 'Яндекс.Директ', variants: ['яндекс директ', 'yandex direct', 'директ'] },
  { canonical: 'Google Ads', variants: ['google ads', 'гугл адс', 'google adwords'] },
  { canonical: 'Аналитика', variants: ['analytics', 'аналитика', 'google analytics', 'яндекс метрика', 'ga4'] },
  // Рекламные кабинеты одной экосистемы — это ОДИН навык (склейка дублей).
  { canonical: 'Таргет в Meta', variants: ['facebook ads', 'fb ads', 'meta ads', 'instagram ads', 'реклама в facebook', 'реклама в instagram', 'реклама в инстаграме', 'реклама в инстаграм', 'таргет в инстаграм', 'таргет в facebook', 'meta реклама', 'facebook', 'фейсбук', 'meta', 'instagram ads manager'] },
  { canonical: 'Таргет во ВКонтакте', variants: ['vk ads', 'вк реклама', 'реклама вконтакте', 'таргет вконтакте', 'vk реклама', 'вк таргет', 'вконтакте реклама'] },
  // Отдельные соцсети как площадки постинга НЕ показываем по одной — обобщаем
  // (см. SKILLS.md). Производственные умения (Видеомонтаж, Reels) — отдельно.
  { canonical: 'Ведение соцсетей', variants: ['ведение соцсетей', 'ведение социальных сетей', 'ведение аккаунтов', 'instagram', 'инстаграм', 'telegram', 'телеграм', 'tiktok', 'тикток', 'youtube', 'ютуб', 'вконтакте', 'вк', 'vk', 'vkontakte', 'vk.com', 'одноклассники', 'ok.ru', 'дзен', 'pinterest', 'threads', 'соцсети', 'социальные сети'] },
  { canonical: 'Медиабаинг', variants: ['media buying', 'медиабаинг', 'медиабайинг', 'медиабаер', 'media buyer', 'медиабайер'] },
  { canonical: 'Лидогенерация', variants: ['lead generation', 'lead gen', 'лидогенерация', 'лидген', 'генерация лидов', 'привлечение лидов'] },
  { canonical: 'Видеомонтаж', variants: ['видеомонтаж', 'монтаж видео', 'video editing', 'монтаж роликов'] },
  { canonical: 'Reels', variants: ['reels', 'рилс', 'рилз', 'reels-монтаж', 'shorts', 'короткие видео'] },
  { canonical: 'Копирайтинг', variants: ['копирайтинг', 'copywriting', 'написание текстов', 'тексты'] },
  { canonical: 'Сторителлинг', variants: ['storytelling', 'сторителлинг', 'сторитейлинг'] },
]

/** Индекс: нормализованный вариант → каноническое отображаемое имя. */
const SYNONYM_INDEX: Map<string, string> = (() => {
  const m = new Map<string, string>()
  for (const g of SYNONYM_GROUPS) {
    m.set(norm(g.canonical), g.canonical)
    for (const v of g.variants) m.set(norm(v), g.canonical)
  }
  return m
})()

/**
 * Привести навык к каноническому ОТОБРАЖАЕМОМУ виду. Если синонима в словаре
 * нет — возвращаем исходное с заглавной буквы (чтобы не терять новые навыки,
 * которых ещё нет в словаре, — их подхватит ИИ-склейщик при пересборке).
 */
export function canonicalSkill(raw: string, override?: SkillOverride): string {
  const key = norm(raw)
  // Наш словарь-сид — приоритет: это выверенные вручную правила склейки
  // (рекламные кабинеты, соцсети, синонимы). ИИ их не должен переименовывать.
  const found = SYNONYM_INDEX.get(key)
  if (found) return found
  // Дальше — вердикт ИИ (для тегов, которых нет в словаре).
  const verdict = override?.get(key)
  if (verdict?.kind === 'skill' && verdict.display) return verdict.display
  const t = raw.trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** Является ли строка осмысленным навыком для данной профессии. */
export function isMeaningfulSkill(raw: string, profession: string, override?: SkillOverride): boolean {
  const key = norm(raw)
  if (!key) return false
  if (STOP_SKILLS.has(key)) return false
  // Самоназвание профессии исключаем всегда (даже если ИИ счёл это навыком):
  // «копирайтинг» у копирайтера ничего не различает.
  const self = PROFESSION_SELF[profession]
  if (self && (self.has(key) || self.has(norm(canonicalSkill(raw, override))))) return false
  // Наш словарь сказал «это навык» (есть каноним) — доверяем словарю, даже если
  // ИИ ошибочно счёл тег шумом/отраслью. Наши правила склейки — авторитет.
  if (SYNONYM_INDEX.has(key)) return true
  // Вердикт ИИ: отрасль/шум — не навык.
  const verdict = override?.get(key)
  if (verdict && verdict.kind !== 'skill') return false
  return true
}

export interface RankedSkill {
  /** Каноническое отображаемое имя (то, что увидит пользователь). */
  name: string
  /** В скольких вакансиях профессии встречается (после склейки синонимов). */
  count: number
  /** Доля вакансий с этим навыком (0..1). */
  frequency: number
}

/**
 * Отранжировать навыки профессии по популярности: чистка → склейка
 * синонимов → подсчёт уникально по вакансии → сортировка по частоте →
 * топ-N. `topN = null` — вернуть всё (для расчётов), число — обрезать (лендинг).
 */
export function rankSkills(
  vacancies: RawVacancy[],
  profession: string,
  topN: number | null = 9,
  override?: SkillOverride,
): RankedSkill[] {
  const total = vacancies.length
  if (total === 0) return []

  const counts = new Map<string, number>()
  for (const v of vacancies) {
    // Уникально по вакансии: один навык в вакансии считаем один раз, даже если
    // он записан двумя синонимами (после склейки они совпадут).
    const seen = new Set<string>()
    for (const raw of v.skills) {
      if (!isMeaningfulSkill(raw, profession, override)) continue
      const canonical = canonicalSkill(raw, override)
      if (seen.has(canonical)) continue
      seen.add(canonical)
      counts.set(canonical, (counts.get(canonical) ?? 0) + 1)
    }
  }

  const ranked: RankedSkill[] = [...counts.entries()]
    .map(([name, count]) => ({ name, count, frequency: count / total }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'))

  return topN === null ? ranked : ranked.slice(0, topN)
}

/**
 * Вернуть копию вакансий с очищенными и канонизированными навыками. Эту
 * очистку прогоняем ОДИН раз перед всеми расчётами (рейтинг, регрессия,
 * уровни), чтобы везде работать с одинаковыми чистыми навыками.
 */
export function cleanVacancySkills(
  vacancies: RawVacancy[],
  profession: string,
  override?: SkillOverride,
): RawVacancy[] {
  return vacancies.map((v) => {
    const cleaned: string[] = []
    const seen = new Set<string>()
    for (const raw of v.skills) {
      if (!isMeaningfulSkill(raw, profession, override)) continue
      const canonical = canonicalSkill(raw, override)
      if (seen.has(canonical)) continue
      seen.add(canonical)
      cleaned.push(canonical)
    }
    return { ...v, skills: cleaned }
  })
}

/** Собрать уникальные нормализованные теги из выборки (для ИИ-нормализатора). */
export function uniqueSkillKeys(vacancies: RawVacancy[]): string[] {
  const set = new Set<string>()
  for (const v of vacancies) {
    for (const raw of v.skills) {
      const k = skillKey(raw)
      if (k) set.add(k)
    }
  }
  return [...set]
}
