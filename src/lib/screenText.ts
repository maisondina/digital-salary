import type { Band, MarketKey } from './screen'

/** Все тексты экрана на двух языках. Подписи — не длиннее строки, процент без пробела. */

export type Lang = 'ru' | 'en'

const nb = '\u00A0'

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

interface Text {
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
  money: (n: number, market: MarketKey) => string
  short: (n: number) => string
  slider: string
  above: (part: string) => string
  middle: string
  lowest: string
  of: (n: number, total: number) => string
  dots: (n: number) => string
  few: string
  noPay: (total: number) => string
  near: string
  skills: string
  order: string
  skill: (name: string) => string
  fitTitle: string
  fitNote: string
  next: string
  levels: string
  levelsNote: string
  bands: Record<Band, string>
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
  'Контент-менеджмент': 'CMS',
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

export const TEXT: Record<Lang, Text> = {
  ru: {
    title: 'Digital Salary: сколько платят диджитал-специалистам',
    language: 'Язык',
    role: 'Профессия',
    market: 'Рынок',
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
    money: (n, m) => `${n.toLocaleString('ru-RU')}${nb}${m === 'ru' ? '₽' : '$'}`,
    short: (n) => (n === 0 ? '0' : n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}${nb}млн` : `${(n / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 0 })}${nb}тыс.`),
    slider: 'Зарплата',
    above: (p) => `Больше, чем в${nb}${p} вакансий`,
    middle: 'Середина рынка',
    lowest: 'Меньше, чем в любой вакансии',
    of: (n, total) => `${n} из${nb}${total}`,
    dots: (n) => `Одна точка — вакансия с${nb}зарплатой, всего ${n}`,
    few: 'вакансий мало, цифры примерные',
    noPay: (n) => `${plural(n, 'вакансии', 'вакансий', 'вакансий')} с${nb}зарплатой`,
    near: 'Сколько платят в близких профессиях',
    skills: 'Ваши навыки',
    order: 'Сначала те, что чаще просят',
    skill: (name) => name,
    fitTitle: 'Вам подходят',
    fitNote: 'вакансий, где у вас есть все нужные навыки, включая вакансии без зарплаты',
    next: 'Что добавит вакансий',
    levels: 'Сколько платят по уровням',
    levelsNote: 'Половина вакансий платит больше, половина — меньше',
    bands: { junior: 'Джуниор', middle: 'Мидл', senior: 'Сеньор' },
    updated: (iso) => `Обновлено ${new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' })}`,
    about: 'Как мы считаем',
    author: 'Автор',
  },
  en: {
    title: 'Digital Salary: what digital specialists are paid',
    language: 'Language',
    role: 'Role',
    market: 'Market',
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
    money: (n, m) => `${m === 'ru' ? '₽' : '$'}${n.toLocaleString('en-US')}`,
    short: (n) => (n === 0 ? '0' : n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 1 })}M` : `${Math.round(n / 1000)}k`),
    slider: 'Pay',
    above: (p) => `More than ${p} of job posts`,
    middle: 'The middle of the market',
    lowest: 'Less than any job post',
    of: (n, total) => `${n} of${nb}${total}`,
    dots: (n) => `One dot is one job post with pay, ${n} in total`,
    few: 'small sample, rough figures',
    noPay: (n) => `job ${plural(n, 'post', 'posts', 'posts')} state pay`,
    near: 'What similar roles pay',
    skills: 'Your skills',
    order: 'Most requested first',
    skill: (name) => SKILL_EN[name] ?? name,
    fitTitle: 'A match for you',
    fitNote: 'job posts where you have every skill they ask for, including posts without pay',
    next: 'What would add more',
    levels: 'Pay by level',
    levelsNote: 'Half of job posts pay more, half pay less',
    bands: { junior: 'Junior', middle: 'Middle', senior: 'Senior' },
    updated: (iso) => `Updated ${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' })}`,
    about: 'How we calculate',
    author: 'Author',
  },
}
