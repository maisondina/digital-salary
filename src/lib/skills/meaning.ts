/**
 * Что работодатель обычно имеет в виду под навыком — одна строка под названием
 * на экране. Пишем по сути работы, без оценок и без «умеет»: навык не «умеют»,
 * им владеют или его применяют (замечание Дины 21.12.2026).
 * Близкие навыки разводим явно: «Создание контента» — производство,
 * «Контент-менеджмент» — размещение и порядок, «Контент-стратегия» — план и цели.
 * Черновик Claude; правки — Дина. Проверка полноты — screenCheck.ts.
 */

export const SKILL_MEANING: Record<string, { ru: string; en: string }> = {
  'Работа с ИИ': { ru: 'Нейросети для черновиков, идей и рутинных задач', en: 'Using AI tools for drafts, ideas and routine tasks' },
  'Ведение соцсетей': { ru: 'Посты, сторис и общение с аудиторией в соцсетях бренда', en: 'Posting and talking to the audience on brand accounts' },
  'Создание контента': { ru: 'Производство постов, фото, видео и текстов под площадку', en: 'Producing posts, photos, videos and copy for a channel' },
  'Контент-менеджмент': { ru: 'Размещение материалов на сайте и в соцсетях, порядок и сроки', en: 'Publishing and organising content on a site or CMS' },
  'Контент-стратегия': { ru: 'План: о чём, для кого и зачем выпускать контент', en: 'Planning what to publish, for whom and why' },
  'Контент-маркетинг': { ru: 'Контент, который приводит клиентов: статьи, рассылки, кейсы', en: 'Content that brings customers: articles, newsletters, cases' },
  'Копирайтинг': { ru: 'Продающие и информационные тексты', en: 'Sales and informational copy' },
  'Редактура': { ru: 'Правка чужих текстов: смысл, структура, стиль', en: 'Improving other people’s texts: meaning, structure, style' },
  'Корректура': { ru: 'Исправление опечаток, орфографии и пунктуации', en: 'Fixing typos, spelling and punctuation' },
  'Фактчекинг': { ru: 'Проверка фактов, цифр и источников', en: 'Checking facts, figures and sources' },
  'SEO': { ru: 'Тексты и страницы, которые находят в поиске', en: 'Copy and pages that rank in search' },
  'Линкбилдинг': { ru: 'Ссылки на сайт с других ресурсов для поиска', en: 'Getting other sites to link to yours' },
  'Email-маркетинг': { ru: 'Рассылки: письма, цепочки, сегменты', en: 'Newsletters, email sequences and segments' },
  'Аналитика': { ru: 'Метрики и отчёты: что сработало и почему', en: 'Metrics and reports on what worked and why' },
  'Английский язык': { ru: 'Работа с текстами и людьми на английском', en: 'Working in English' },
  'Видеомонтаж': { ru: 'Монтаж роликов, чаще коротких для соцсетей', en: 'Editing videos, mostly short ones for social media' },
  'Инфлюенс-маркетинг': { ru: 'Реклама у блогеров: поиск, договорённости, контроль', en: 'Working with creators and bloggers on promotion' },
  'Комьюнити-менеджмент': { ru: 'Живое сообщество вокруг бренда: чаты, модерация, события', en: 'Building and moderating a brand community' },
  'Лидогенерация': { ru: 'Заявки от потенциальных клиентов из рекламы и контента', en: 'Generating leads from ads and content' },
  'Медиабаинг': { ru: 'Закупка рекламного трафика, часто в арбитраже', en: 'Buying ad traffic, often for affiliate offers' },
  'Перформанс-маркетинг': { ru: 'Реклама, которую оценивают по заявкам и продажам', en: 'Advertising judged by leads and sales' },
  'Таргет в Meta': { ru: 'Реклама в Instagram и Facebook', en: 'Ads on Instagram and Facebook' },
  'Таргет во ВКонтакте': { ru: 'Реклама во ВКонтакте', en: 'Ads on VK' },
  'Яндекс.Директ': { ru: 'Реклама в поиске и сетях Яндекса', en: 'Ads on Yandex search and network' },
  'Google Ads': { ru: 'Реклама в поиске и сетях Google', en: 'Ads on Google search and network' },
  'Контекстная реклама': { ru: 'Реклама в поисковиках по запросам', en: 'Search ads triggered by queries' },
  'Figma': { ru: 'Макеты и простая графика в Figma', en: 'Layouts and simple graphics in Figma' },
  'Дизайн в Canva': { ru: 'Простая графика для постов и презентаций в Canva', en: 'Simple graphics for posts and slides in Canva' },
  'Сторителлинг': { ru: 'Подача через истории и героев', en: 'Telling a message through stories and characters' },
  'Воронки продаж': { ru: 'Путь клиента от первого касания до покупки', en: 'The customer path from first touch to purchase' },
  'A/B-тесты': { ru: 'Сравнение двух вариантов, чтобы выбрать лучший', en: 'Comparing two versions to pick the better one' },
  'Юнит-экономика': { ru: 'Расчёт, окупается ли клиент и реклама', en: 'Working out whether a customer and ads pay off' },
  'Локализация': { ru: 'Адаптация текстов под другой язык и культуру', en: 'Adapting copy for another language and culture' },
  'Техническая документация': { ru: 'Инструкции, справка и описания продукта', en: 'Manuals, help articles and product docs' },
}
