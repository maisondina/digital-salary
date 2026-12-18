import { describe, it, expect } from 'vitest'
import { professionByTitle as p } from '../src/lib/extractors/titleRules'

describe('профессия по названию', () => {
  it.each([
    ['Копирайтер', 'Копирайтер'],
    ['Senior Copywriter', 'Копирайтер'],
    ['SEO-копирайтер', 'Копирайтер'],
    ['Редактор Telegram-канала', 'Редактор'],
    ['UX-редактор', 'UX-редактор'],
    ['Senior UX Writer', 'UX-редактор'],
    ['Технический писатель', 'Технический писатель'],
    ['SEO-специалист', 'SEO-специалист'],
    ['Таргетолог VK', 'Таргетолог'],
    ['Performance-маркетолог', 'Таргетолог'],
    ['Media Buyer', 'Таргетолог'],
    ['SMM-менеджер', 'SMM-специалист'],
    ['Social Media Manager', 'SMM-специалист'],
    ['Контент-маркетолог', 'Контент-маркетолог'],
    ['Junior Traffic Specialist (TikTok)', 'Таргетолог'],
    ['User Acquisition Manager (Gamedev)', 'Таргетолог'],
  ])('%s → %s', (title, prof) => expect(p(title)).toBe(prof))

  it.each(['Маркетолог', 'Корректор', 'Видеомонтажёр', 'PR-менеджер', 'Product Marketing Manager', 'Video Editor', 'Менеджер по продажам', 'Head of Marketing', 'Head of SEO (iGaming)', 'SMM-директор', 'Тимлид таргетологов', 'Affiliate Manager', 'Бильд-редактор', 'Графический дизайнер', ''])(
    '%s → не наша профессия',
    (title) => expect(p(title)).toBeNull(),
  )
})
