/**
 * Профессия по названию вакансии — без ИИ.
 *
 * Зачем: классификация через OpenAI встала (кончились кредиты), и всё, что собрано
 * после 6.07.2026, оставалось без профессии — сайт показывал данные полугодовой давности.
 * Правила повторяют PROFESSIONS.md / professionRules.ts, но только по названию.
 * Принцип тот же: при сомнении — null (лучше пропустить, чем испортить медиану).
 *
 * Порядок важен: сначала исключения, потом узкие профессии, потом широкие.
 * Точность сверяется с прежней разметкой ИИ (tests/titleRules.test.ts и
 * отчёт сверки в docs/errors.md).
 */

import type { Profession } from './professionRules'

type Rule = { re: RegExp; prof: Exclude<Profession, null> | null }

// \b в JS не работает с кириллицей — границы слова задаём явно.
const B = '(?:^|[^a-zа-яё0-9])'

export const TITLE_RULES: Rule[] = [
  // ── Исключения (null) ──
  { re: new RegExp(`${B}(корректор|proofread|сценарист|screenwriter|методолог|автор курс|instructional design|pr[- ]?(менеджер|специалист|manager|specialist)|бренд[- ]?менеджер|brand manager|креативн\\S* (директор|продюсер)|creative (director|producer)|product marketing|продуктов\\S* маркетолог|video editor|видеомонтаж|монтаж[её]р|motion|дизайнер|designer(?! .*content)|разработчик|developer|engineer(?!.*documentation)|продаж|sales|аккаунт|account manager|hr(?![a-z])|рекрутер|recruit|affiliate|модератор|moderator|бильд)`, 'i'), prof: null },
  // Управленцы: ИИ-разметка их исключала — другие деньги и другая работа.
  { re: new RegExp(`${B}(head of|director|директор|руководитель|тимлид|team ?lead|teamlead|chief)`, 'i'), prof: null },
  
  // ── Узкие профессии ──
  { re: new RegExp(`${B}(ux[- ]?(редактор|writer|райтер|копирайтер)|content design(er)?|microcopy|ux[- ]?writ)`, 'i'), prof: 'UX-редактор' },
  { re: new RegExp(`${B}(техническ\\S* писател|tech(nical)? writer|documentation (engineer|specialist|writer)|техпис)`, 'i'), prof: 'Технический писатель' },
  { re: new RegExp(`${B}(seo[- ]?(копирайтер|copywriter|автор|writer))`, 'i'), prof: 'Копирайтер' },
  { re: new RegExp(`${B}(seo|поисков\\S* оптимизатор|линкбилдер|link ?builder|search engine optimi)`, 'i'), prof: 'SEO-специалист' },
  { re: new RegExp(`${B}(таргетолог|target(ologist)?|медиабайер|media ?buyer|ppc|контекстн\\S* реклам|директолог|performance[- ]?(маркетолог|marketing|marketer|manager|specialist)|paid (social|media|search|ads)|google ads specialist|ads specialist|арбитраж|traffic (manager|specialist|buyer)|трафик[- ]?менеджер|user acquisition)`, 'i'), prof: 'Таргетолог' },
  { re: new RegExp(`${B}(smm|social media|соцсет|community manager|комьюнити[- ]?менеджер|менеджер сообщест)`, 'i'), prof: 'SMM-специалист' },
  { re: new RegExp(`${B}(контент[- ]?маркетолог|content market|контент[- ]?стратег|content strateg|head of content|руководитель контент)`, 'i'), prof: 'Контент-маркетолог' },
  { re: new RegExp(`${B}(копирайтер|copywriter|контент[- ]?райтер|content writer|автор (стат|текст|контент|истор|пост)|райтер|writer$|пишущий автор)`, 'i'), prof: 'Копирайтер' },
  { re: new RegExp(`${B}(редактор|editor(?!.*video)|editorial)`, 'i'), prof: 'Редактор' },
]

/** Профессия по названию; null — не наша или спорная. */
export function professionByTitle(title: string | null | undefined): Profession {
  const t = (title ?? '').trim()
  if (!t) return null
  for (const r of TITLE_RULES) if (r.re.test(t)) return r.prof
  return null
}
