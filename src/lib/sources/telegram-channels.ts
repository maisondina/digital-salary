/**
 * Список Telegram-каналов, по которым мы собираем вакансии.
 *
 * Источник правды — `SOURCES.md` в корне проекта. Здесь мы держим тот же
 * список в виде кода, потому что коннектору с ним работать удобнее, чем
 * парсить markdown. При расширении нового канала — добавлять и сюда, и
 * в SOURCES.md (и переводить там в раздел «Подключённые»).
 *
 * Поля:
 *   handle      — короткое имя канала, например 'work_copywriters'.
 *                 Без '@', без 't.me/'. URL формируется как https://t.me/s/<handle>.
 *   note        — короткая заметка, что это за канал и почему он у нас.
 *   professions — какие наши профессии этот канал предположительно покрывает.
 *                 Используется как подсказка для приоритетной выгрузки и
 *                 для пост-анализа (если канал помечен как «копирайтерский»,
 *                 а ловятся только SMM-вакансии — это сигнал пересмотреть).
 *   tier        — приоритет:
 *                   'core'    — заведомо профильные (копирайтинг, редактура);
 *                   'broad'   — общедиджитал/удалёнка, поток смешанный;
 *                   'future'  — для будущих профессий (PR, продакты, EdTech),
 *                               пока качаем, но в калькулятор не идёт.
 *
 * См. memory:
 *   - [[digital-salary-sources-journal]] — все каналы и сайты живут в SOURCES.md.
 *   - [[digital-salary-freshness-principle]] — мёртвые/архивные не подключаем.
 */

export type ChannelTier = 'core' | 'broad' | 'future'

export interface TelegramChannel {
  handle: string
  note: string
  professions: string[]
  tier: ChannelTier
}

// Краткие обозначения наборов профессий, чтобы не повторять руками.
const ALL_V1 = ['Копирайтер', 'Редактор', 'UX-редактор', 'Контент-маркетолог', 'Технический писатель', 'SMM-специалист', 'Таргетолог', 'SEO-специалист']
const TEXT_PROFS = ['Копирайтер', 'Редактор', 'Контент-маркетолог']
const SMM_PROFS = ['SMM-специалист', 'Контент-маркетолог']
const TARGET_PROFS = ['Таргетолог']
const UX_PROFS = ['UX-редактор']
const DESIGN_PROFS = ['UX-редактор'] // дизайн-каналы редко, но UX-редактор оттуда

export const TELEGRAM_CHANNELS: TelegramChannel[] = [
  // ============================================
  // CORE — профильные каналы, известная тематика
  // ============================================

  // -- Тексты, копирайтеры, редакторы --
  { handle: 'work_copywriters', note: 'Работа для копирайтеров и редакторов', professions: TEXT_PROFS, tier: 'core' },
  { handle: 'copywriter_vacancies', note: 'Вакансии копирайтерам', professions: TEXT_PROFS, tier: 'core' },
  { handle: 'edit_zp', note: 'Редактура (профильно)', professions: TEXT_PROFS, tier: 'core' },
  { handle: 'textodromo', note: 'Тексты, авторы', professions: TEXT_PROFS, tier: 'core' },
  { handle: 'Work4writers', note: 'Редактура, тексты', professions: TEXT_PROFS, tier: 'core' },
  { handle: 'work_editor', note: 'Редакторы', professions: TEXT_PROFS, tier: 'core' },
  { handle: 'kopirayteri_vakansii', note: 'Копирайтеры (явно)', professions: TEXT_PROFS, tier: 'core' },
  { handle: 'text_jobs', note: 'Текстовые вакансии', professions: TEXT_PROFS, tier: 'core' },
  { handle: 'textmoney', note: 'Тексты, гонорары', professions: TEXT_PROFS, tier: 'core' },
  { handle: 'journ_remote', note: 'Журналисты, удалёнка', professions: TEXT_PROFS, tier: 'core' },

  // -- UX-редакторы, UX/UI дизайн (откуда подмешиваются UX writer) --
  { handle: 'ux_writer_jobs', note: 'UX writer (явно)', professions: UX_PROFS, tier: 'core' },
  { handle: 'global_ux_ui_jobs', note: 'UX/UI', professions: UX_PROFS, tier: 'core' },
  { handle: 'design_jobs_uxui', note: 'UX/UI', professions: DESIGN_PROFS, tier: 'core' },
  { handle: 'uiux_jobs_resumes', note: 'UI/UX Jobs', professions: DESIGN_PROFS, tier: 'core' },
  { handle: 'jun_hi_vacancies', note: 'Дизайн (60k+)', professions: DESIGN_PROFS, tier: 'broad' },
  { handle: 'designer_vacancies', note: 'Дизайнеры', professions: DESIGN_PROFS, tier: 'broad' },
  { handle: 'designer_ru_work', note: 'Дизайнеры', professions: DESIGN_PROFS, tier: 'broad' },
  { handle: 'designodromo', note: 'Дизайн', professions: DESIGN_PROFS, tier: 'broad' },
  { handle: 'freelancer_group_design', note: 'Дизайн-фриланс', professions: DESIGN_PROFS, tier: 'broad' },
  { handle: 'wntddesign', note: 'Дизайн', professions: DESIGN_PROFS, tier: 'broad' },
  { handle: 'zakaz_design', note: 'Заказы на дизайн', professions: DESIGN_PROFS, tier: 'broad' },

  // -- Маркетинг (SMM, таргет, контент) --
  { handle: 'marketing_jobs', note: 'Маркетинг в целом', professions: [...SMM_PROFS, ...TARGET_PROFS], tier: 'core' },
  { handle: 'forallmarketing', note: 'Маркетинг широкий', professions: [...SMM_PROFS, ...TARGET_PROFS], tier: 'core' },
  { handle: 'marketing_rabota_jobs', note: 'Маркетинг', professions: [...SMM_PROFS, ...TARGET_PROFS], tier: 'core' },
  { handle: 'marketingmonsterclub', note: 'Маркетинг', professions: [...SMM_PROFS, ...TARGET_PROFS], tier: 'broad' },
  { handle: 'rabota_marketing_juniors', note: 'Маркетинг junior', professions: [...SMM_PROFS, ...TARGET_PROFS], tier: 'broad' },

  // -- SMM (профильно) --
  { handle: 'dnative_job100', note: 'Digital (SMM/таргет)', professions: SMM_PROFS, tier: 'broad' },
  { handle: 'dnative_job', note: 'Digital (SMM/таргет)', professions: SMM_PROFS, tier: 'broad' },
  { handle: 'smmlancer', note: 'SMM', professions: SMM_PROFS, tier: 'core' },
  { handle: 'smm_vakansiii', note: 'SMM', professions: SMM_PROFS, tier: 'core' },
  { handle: 'vakansii_smm', note: 'SMM', professions: SMM_PROFS, tier: 'core' },
  { handle: 'smmfreelancer', note: 'SMM-фриланс', professions: SMM_PROFS, tier: 'core' },
  { handle: 'smm_leads', note: 'SMM-лиды', professions: SMM_PROFS, tier: 'core' },

  // -- Медиа --
  { handle: 'forallmedia', note: 'Медиа', professions: TEXT_PROFS, tier: 'broad' },
  { handle: 'mediajobs_ru', note: 'Медиа-вакансии', professions: TEXT_PROFS, tier: 'core' },

  // ============================================
  // BROAD — общедиджитал, поток смешанный
  // ============================================
  { handle: 'freelansta', note: 'Фриланс', professions: ALL_V1, tier: 'broad' },
  { handle: 'zdemcv', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'huggabletalents', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'workasap', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'normrabota', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'self_ma', note: 'Низкая плотность, но 70% с вилкой', professions: ALL_V1, tier: 'broad' },
  { handle: 'dddwork', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'hiredge', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'heyanie', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'cliquejobs', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'budujobs', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'normremote', note: 'Удалёнка', professions: ALL_V1, tier: 'broad' },
  { handle: 'digital_jobster', note: 'Digital', professions: ALL_V1, tier: 'broad' },
  { handle: 'rabota_go', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'rabota_freelancee', note: 'Фриланс', professions: ALL_V1, tier: 'broad' },
  { handle: 'rcm_job', note: 'Recruitment? — уточнить', professions: ALL_V1, tier: 'broad' },
  { handle: 'vacanciesrus', note: 'Digital вакансии', professions: ALL_V1, tier: 'broad' },
  { handle: 'polyaluzjob', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'vdhl_good', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'perezvonyu', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'jobpower', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'rassvet_pro', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'bbe_jobs', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'hcareers_jobs', note: 'Карьера', professions: ALL_V1, tier: 'broad' },
  { handle: 'myresume_ru', note: 'Резюме/вакансии', professions: ALL_V1, tier: 'broad' },
  { handle: 'workk_on', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'frilancekomfort', note: 'Фриланс', professions: ALL_V1, tier: 'broad' },
  { handle: 'vacantcist', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'frelanserr', note: 'Фриланс', professions: ALL_V1, tier: 'broad' },
  { handle: 'wildissimo_job', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'sova_freelance', note: 'Фриланс', professions: ALL_V1, tier: 'broad' },
  { handle: 'vacansii_sz', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'careerperm', note: 'Карьера', professions: ALL_V1, tier: 'broad' },
  { handle: 'hunty_jobs', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'vakansii_frilans01', note: 'Фриланс', professions: ALL_V1, tier: 'broad' },
  { handle: 'vakansii_0', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'udafrii', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'FreeWorkFeed', note: 'Удалёнка', professions: ALL_V1, tier: 'broad' },
  { handle: 'rdmru', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'p_rabota', note: 'Разное', professions: ALL_V1, tier: 'broad' },
  { handle: 'young_relocate', note: 'Релокация', professions: ALL_V1, tier: 'broad' },
  { handle: 'Visionisland', note: 'Тематика уточняется', professions: ALL_V1, tier: 'broad' },

  // -- IT-каналы (для SEO/техпис; разработчиков фильтр режет) --
  { handle: 'geekjobs', note: 'IT, возможно пересекается с сайтом geekjob.ru', professions: ['SEO-специалист', 'Технический писатель'], tier: 'broad' },
  { handle: 'it_vakansii_jobs', note: 'IT', professions: ['SEO-специалист', 'Технический писатель'], tier: 'broad' },
  { handle: 'youritjob', note: 'IT', professions: ['SEO-специалист', 'Технический писатель'], tier: 'broad' },

  // -- Junior-вакансии (часто без вилки, но иногда полезные) --
  { handle: 'jobs_juniors_remote', note: 'Junior удалёнка', professions: ALL_V1, tier: 'broad' },
  { handle: 'junior_designers', note: 'Junior дизайн', professions: DESIGN_PROFS, tier: 'broad' },
  { handle: 'juniors_managers_jobs', note: 'Junior менеджеры', professions: ALL_V1, tier: 'broad' },

  // ============================================
  // FUTURE — не идут в калькулятор v1, но сохраняем как идею.
  // Эти каналы либо точно не содержат наших профессий (разработчики,
  // QA, gamedev, продакты), либо ниша другая (HR, PR). Когда расширим
  // калькулятор за пределы текстов/маркетинга — переведём в broad.
  // ============================================
  { handle: 'productjobgo', note: 'Продакты', professions: [], tier: 'future' },
  { handle: 'digital_hr', note: 'HR в digital', professions: [], tier: 'future' },
  { handle: 'edujobs', note: 'EdTech', professions: [], tier: 'future' },
  { handle: 'jobforpr', note: 'PR', professions: [], tier: 'future' },
  { handle: 'post_wintour_jobs', note: 'PR/туризм', professions: [], tier: 'future' },
  { handle: 'tj_collega', note: 'Вакансии Т-Банка, без вилок', professions: [], tier: 'future' },
  { handle: 'products_jobs_projects', note: 'Продакты, проджекты', professions: [], tier: 'future' },
  { handle: 'product_jobs', note: 'Продакты', professions: [], tier: 'future' },
  { handle: 'hireproproduct', note: 'Продакты', professions: [], tier: 'future' },
  { handle: 'hr_jobs_rabota', note: 'HR', professions: [], tier: 'future' },
  { handle: 'qa_jobs_rabota', note: 'QA', professions: [], tier: 'future' },
  { handle: 'juniors_intern_developers', note: 'Junior разработка', professions: [], tier: 'future' },
  { handle: 'dev_connectablejobs', note: 'Разработчики', professions: [], tier: 'future' },
  { handle: 'opento_dev', note: 'Разработчики', professions: [], tier: 'future' },
  { handle: 'devs_it', note: 'Разработчики', professions: [], tier: 'future' },
  { handle: 'backend_frontend_jobs', note: 'Разработчики', professions: [], tier: 'future' },
  { handle: 'java_rabota', note: 'Java', professions: [], tier: 'future' },
  { handle: 'c_rabota', note: 'C/C++', professions: [], tier: 'future' },
  { handle: 'job_analyst_datascience', note: 'Аналитики/DataScience', professions: [], tier: 'future' },
  { handle: 'unity_jobs', note: 'Unity/gamedev', professions: [], tier: 'future' },
  { handle: 'rabota_v_gamedeve', note: 'Gamedev', professions: [], tier: 'future' },
  { handle: 'artisthh', note: 'Художники', professions: [], tier: 'future' },
  { handle: 'butukovuy_lux', note: 'Тематика уточняется', professions: [], tier: 'future' },
  { handle: 'rueventjob', note: 'Event-вакансии', professions: [], tier: 'future' },

  // ============================================
  // НЕ ВАКАНСИИ, но полезные источники (НЕ для парсера вакансий!).
  // Дина пометила эти каналы как «не вакансии, но интересные источники»:
  // зарплатные дайджесты, финансы, сообщества. Сюда не подключаем —
  // они для бенчмарков и будущей задачи «самоотчёты». Записаны как
  // future-каналы с professions=[], чтобы не путались в сборе.
  // ============================================
  { handle: 'local_talent', note: 'НЕ вакансии. Сообщество, полезно для самоотчётов', professions: [], tier: 'future' },
  { handle: 'sweety_salary', note: 'НЕ вакансии. Зарплатный канал — для бенчмарков', professions: [], tier: 'future' },
  { handle: 'finspoved', note: 'НЕ вакансии. Финансовые исповеди', professions: [], tier: 'future' },
]

/** Каналы, релевантные конкретной профессии (по полю professions). */
export function channelsForProfession(profession: string): TelegramChannel[] {
  return TELEGRAM_CHANNELS.filter((c) => c.professions.includes(profession))
}

/** Все «активные» каналы — core + broad. Future-каналы не идут в калькулятор. */
export function activeChannels(): TelegramChannel[] {
  return TELEGRAM_CHANNELS.filter((c) => c.tier !== 'future')
}
