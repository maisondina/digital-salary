import type { MarketKey } from './screen'
import { SKILL_MEANING } from './skills/meaning'

/**
 * Все тексты экрана на двух языках (v6, 21.12.2026). Правила Дины: подписи не длиннее
 * строки, процент слитно, непонятных слов («четверть», «перцентиль») нет,
 * недоказанное не пишем, очевидных подсказок нет.
 */

export type Lang = 'ru' | 'en'

const nb = '\u00A0'

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

export interface Text {
  title: string
  language: string
  role: string
  market: string
  russia: string
  usa: string
  period: string
  month: string
  year: string
  roles: Record<string, string>
  /** «Сколько платят копирайтеру в России» */
  heading: (role: string, market: MarketKey) => string
  money: (n: number, market: MarketKey) => string
  short: (n: number, market: MarketKey) => string
  usual: string
  range: (from: string, to: string) => string
  perPeriod: (period: 'month' | 'year', middle: string) => string
  zoneLow: string
  zoneUsual: string
  zoneHigh: string
  scaleNote: string
  basis: (n: number, months: number) => string
  few: string
  checkLabel: string
  checkPlaceholder: string
  checkEmpty: string
  verdictLow: string
  verdictUsual: string
  verdictHigh: string
  above: (part: string) => string
  of: (n: number, total: number) => string
  you: string
  skillsTitle: (role: string) => string
  colSkill: string
  colFreq: string
  colPay: string
  skillsNote: (min: number) => string
  skill: (name: string) => string
  meaning: (name: string) => string
  updated: (iso: string) => string
  about: string
  author: string
}

/** Имена навыков в данных русские (словарь catalog.ts); для английского экрана — перевод. */
export const SKILL_EN: Record<string, string> = {
  'Email-маркетинг': 'Email marketing',
  'A/B-тесты': 'A/B testing',
  'Аналитика': 'Analytics',
  'Английский язык': 'English',
  'Ведение соцсетей': 'Social media',
  'Воронки продаж': 'Sales funnels',
  'Видеомонтаж': 'Video editing',
  'Дизайн в Canva': 'Canva',
  'Инфлюенс-маркетинг': 'Influencer marketing',
  'Комьюнити-менеджмент': 'Community management',
  'Контекстная реклама': 'Search ads',
  'Контент-маркетинг': 'Content marketing',
  'Контент-менеджмент': 'Content management',
  'Контент-стратегия': 'Content strategy',
  'Корректура': 'Proofreading',
  'Копирайтинг': 'Copywriting',
  'Лидогенерация': 'Lead generation',
  'Линкбилдинг': 'Link building',
  'Локализация': 'Localization',
  'Медиабаинг': 'Media buying',
  'Перформанс-маркетинг': 'Performance marketing',
  'Работа с ИИ': 'AI tools',
  'Редактура': 'Editing',
  'Сторителлинг': 'Storytelling',
  'Создание контента': 'Content creation',
  'Таргет в Meta': 'Meta ads',
  'Таргет во ВКонтакте': 'VK ads',
  'Техническая документация': 'Technical documentation',
  'Фактчекинг': 'Fact-checking',
  'Юнит-экономика': 'Unit economics',
  'Яндекс.Директ': 'Yandex Direct',
}

const RU_DAT: Record<string, string> = {
  copywriter: 'копирайтеру',
  editor: 'редактору',
  'ux-editor': 'UX-редактору',
  'content-marketer': 'контент-маркетологу',
  'technical-writer': 'техническому писателю',
  smm: 'SMM-специалисту',
  targetolog: 'таргетологу',
  seo: 'SEO-специалисту',
}
const RU_GEN: Record<string, string> = {
  copywriter: 'копирайтера',
  editor: 'редактора',
  'ux-editor': 'UX-редактора',
  'content-marketer': 'контент-маркетолога',
  'technical-writer': 'технического писателя',
  smm: 'SMM-специалиста',
  targetolog: 'таргетолога',
  seo: 'SEO-специалиста',
}
const EN_ONE: Record<string, string> = {
  copywriter: 'copywriter',
  editor: 'editor',
  'ux-editor': 'UX writer',
  'content-marketer': 'content marketer',
  'technical-writer': 'technical writer',
  smm: 'social media manager',
  targetolog: 'paid ads specialist',
  seo: 'SEO specialist',
}

const thousands = (n: number) => `${Math.round(n / 1000).toLocaleString('ru-RU')}${nb}тыс.`

export const TEXT: Record<Lang, Text> = {
  ru: {
    title: 'Digital Salary: сколько платят диджитал-специалистам',
    language: 'Язык',
    role: 'Профессия',
    market: 'Страна',
    russia: 'Россия',
    usa: 'США',
    period: 'Период',
    month: 'в месяц',
    year: 'в год',
    roles: {
      copywriter: 'Копирайтер',
      editor: 'Редактор',
      'ux-editor': 'UX-редактор',
      'content-marketer': 'Контент-маркетолог',
      'technical-writer': 'Технический писатель',
      smm: 'SMM-специалист',
      targetolog: 'Таргетолог',
      seo: 'SEO-специалист',
    },
    heading: (r, m) => `Сколько платят ${RU_DAT[r]} в${nb}${m === 'ru' ? 'России' : 'США'}`,
    money: (n, m) => (m === 'ru' ? `${n.toLocaleString('ru-RU')}${nb}₽` : `$${n.toLocaleString('ru-RU')}`),
    short: (n, m) => `${m === 'ru' ? '' : '$'}${thousands(n)}`,
    usual: 'Обычно платят',
    range: (a, b) => `${a}${nb}— ${b}`,
    perPeriod: (p, mid) => `${p === 'month' ? 'в месяц' : 'в год'}. Середина рынка${nb}— ${mid}`,
    zoneLow: 'ниже обычного',
    zoneUsual: 'обычно',
    zoneHigh: 'выше обычного',
    scaleNote: `Синее${nb}— зарплаты половины вакансий. Шкала без 10% самых низких и${nb}самых высоких.`,
    basis: (n, months) => `По ${n} ${plural(n, 'вакансии', 'вакансиям', 'вакансиям')} с${nb}зарплатой за ${months}${nb}${plural(months, 'месяц', 'месяца', 'месяцев')}`,
    few: 'вакансий мало, цифры примерные',
    checkLabel: 'Сравните свою зарплату или оффер',
    checkPlaceholder: `Например, 80${nb}000`,
    checkEmpty: 'Введите сумму, и покажем её место на шкале',
    verdictLow: 'Ниже обычного',
    verdictUsual: 'В рынке',
    verdictHigh: 'Выше обычного',
    above: (p) => `больше, чем в${nb}${p} вакансий`,
    of: (n, total) => `${n} из${nb}${total}`,
    you: 'вы',
    skillsTitle: (r) => `Что просят в вакансиях ${RU_GEN[r]}`,
    colSkill: 'Навык',
    colFreq: 'Как часто просят',
    colPay: `Середина зарплаты в${nb}таких вакансиях`,
    skillsNote: (min) => `«—» значит, что вакансий с${nb}зарплатой меньше ${min}. Середина по навыку${nb}— не его цена: такие вакансии отличаются и${nb}другим.`,
    skill: (name) => name,
    meaning: (name) => SKILL_MEANING[name]?.ru ?? '',
    updated: (iso) => `Обновлено ${new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' })}`,
    about: 'Как мы считаем',
    author: 'Автор',
  },
  en: {
    title: 'Digital Salary: what digital specialists are paid',
    language: 'Language',
    role: 'Role',
    market: 'Country',
    russia: 'Russia',
    usa: 'US',
    period: 'Period',
    month: 'per month',
    year: 'per year',
    roles: {
      copywriter: 'Copywriter',
      editor: 'Editor',
      'ux-editor': 'UX writer',
      'content-marketer': 'Content marketer',
      'technical-writer': 'Technical writer',
      smm: 'Social media manager',
      targetolog: 'Paid ads specialist',
      seo: 'SEO specialist',
    },
    heading: (r, m) => `What a ${EN_ONE[r]} earns in ${m === 'ru' ? 'Russia' : 'the US'}`,
    money: (n, m) => `${m === 'ru' ? '₽' : '$'}${n.toLocaleString('en-US')}`,
    short: (n, m) => `${m === 'ru' ? '₽' : '$'}${Math.round(n / 1000)}k`,
    usual: 'Typical pay',
    range: (a, b) => `${a}–${b}`,
    perPeriod: (p, mid) => `${p === 'month' ? 'per month' : 'per year'}. Middle of the market: ${mid}`,
    zoneLow: 'below typical',
    zoneUsual: 'typical',
    zoneHigh: 'above typical',
    scaleNote: 'Blue is what half of job posts pay. The lowest and highest 10% are left off the scale.',
    basis: (n, months) => `From ${n} job ${plural(n, 'post', 'posts', 'posts')} with pay over ${months} months`,
    few: 'few posts, rough figures',
    checkLabel: 'Compare your pay or an offer',
    checkPlaceholder: 'For example, 80,000',
    checkEmpty: 'Enter an amount to see where it sits on the scale',
    verdictLow: 'Below typical',
    verdictUsual: 'Typical',
    verdictHigh: 'Above typical',
    above: (p) => `more than ${p} of job posts`,
    of: (n, total) => `${n} of${nb}${total}`,
    you: 'you',
    skillsTitle: (r) => `What ${EN_ONE[r]} job posts ask for`,
    colSkill: 'Skill',
    colFreq: 'How often asked',
    colPay: 'Median pay in these posts',
    skillsNote: (min) => `“—” means fewer than ${min} posts with pay. A skill’s median is not its price: these posts differ in other ways too.`,
    skill: (name) => SKILL_EN[name] ?? name,
    meaning: (name) => SKILL_MEANING[name]?.en ?? '',
    updated: (iso) => `Updated ${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' })}`,
    about: 'How we calculate',
    author: 'Author',
  },
}
