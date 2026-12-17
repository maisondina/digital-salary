/**
 * Копилка вакансий в Supabase (Postgres) — накопление сырья по дням.
 *
 * Зачем база, а не файл: Hirify хранит вакансии только ~месяц, потом стирает.
 * Чтобы иметь историю на 3–6 месяцев (особенно для редких профессий вроде
 * UX-редактуры) и не терять данные, мы ежедневно складываем свежий снимок к
 * себе. Дубли невозможны: в БД стоит UNIQUE(source, source_id) — повторная
 * вставка той же вакансии не плодит копий, а обновляет «когда последний раз
 * видели» (last_seen_at).
 *
 * Окна «актуальности» НЕ зашиты в хранилище — применяются при чтении
 * (фильтр по posted_at). Так их можно менять (30 дней для зарплат, 180 для
 * навыков), не трогая накопленные данные. См. METHODOLOGY.md → «Свежесть».
 *
 * Работаем через REST Supabase (PostgREST) обычным fetch — без SDK, как и
 * остальные коннекторы проекта. Нужен серверный ключ (service role): он
 * обходит RLS и используется только в фоновом пайплайне, в браузер не попадает.
 *
 * Переменные окружения (.env.local):
 *   SUPABASE_URL=https://<ref>.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY=<секретный ключ из Dashboard → Settings → API>
 */

import type { RawVacancy, Market } from '../sources/types'

function config(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return { url: url.replace(/\/$/, ''), key }
}

function headers(key: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...extra,
  }
}

/** Строка таблицы vacancies (то, что реально лежит в БД). */
interface VacancyRow {
  source: string
  source_id: string
  title: string | null
  employer: string | null
  description: string | null
  salary_min: number | null
  salary_max: number | null
  currency: string | null
  salary_usd: number | null
  market: string
  grade_raw: string | null
  country: string | null
  remote: boolean
  work_format: string | null
  tags_raw: string[]
  posted_at: string | null
  last_seen_at: string
}

/** RawVacancy → строка БД. first_seen_at НЕ шлём (ставится один раз по умолчанию). */
function toRow(v: RawVacancy, seenAt: string): VacancyRow {
  return {
    source: v.source,
    source_id: v.sourceId,
    title: v.title ?? null,
    employer: v.employer ?? null,
    description: v.text ?? null,
    salary_min: v.salary?.from ?? null,
    salary_max: v.salary?.to ?? null,
    currency: v.salary?.currency ?? null,
    salary_usd: typeof v.salaryUsd === 'number' ? v.salaryUsd : null,
    market: v.market ?? 'cis',
    grade_raw: v.grade ?? null,
    country: v.location?.country ?? null,
    remote: v.location?.remote ?? false,
    work_format: null,
    tags_raw: Array.isArray(v.skills) ? v.skills : [],
    posted_at: v.postedAt ? v.postedAt.toISOString() : null,
    last_seen_at: seenAt,
  }
}

/** Строка БД → RawVacancy для расчётного пайплайна (профессию проставит классификатор).
 *  postedAt: если у источника даты нет — берём first_seen_at (когда мы увидели),
 *  чтобы окно свежести по возрасту всегда имело на что опереться. */
function fromRow(r: VacancyRow & { posted_at: string | null; first_seen_at?: string }): RawVacancy {
  const effectiveDate = r.posted_at ?? r.first_seen_at ?? null
  return {
    source: r.source as RawVacancy['source'],
    sourceId: r.source_id,
    profession: '',
    professionRaw: r.title ?? '',
    title: r.title ?? '',
    employer: r.employer,
    salary: { from: r.salary_min, to: r.salary_max, currency: (r.currency ?? 'USD') as RawVacancy['salary']['currency'] },
    location: { city: null, country: r.country, remote: r.remote },
    skills: Array.isArray(r.tags_raw) ? r.tags_raw : [],
    text: r.description ?? '',
    url: null,
    postedAt: effectiveDate ? new Date(effectiveDate) : null,
    fetchedAt: new Date(),
    salaryUsd: typeof r.salary_usd === 'number' ? r.salary_usd : null,
    market: (r.market as Market) ?? 'cis',
    grade: r.grade_raw,
  }
}

export class VacancyStoreNotConfigured extends Error {
  constructor() {
    super('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY не заданы в .env.local — копилка недоступна.')
    this.name = 'VacancyStoreNotConfigured'
  }
}

/** Доступна ли копилка (заданы ли ключи). */
export function isStoreConfigured(): boolean {
  return config() !== null
}

/**
 * Сохранить пачку вакансий (upsert). Новые — вставляются, уже известные —
 * обновляются (last_seen_at и поля, на случай если источник их поправил).
 * Дубли невозможны благодаря UNIQUE(source, source_id) на стороне БД.
 * Возвращает, сколько строк отправлено.
 */
export async function upsertVacancies(vacancies: RawVacancy[], batchSize = 500): Promise<number> {
  const cfg = config()
  if (!cfg) throw new VacancyStoreNotConfigured()
  if (vacancies.length === 0) return 0

  const seenAt = new Date().toISOString()
  const rows = vacancies.map((v) => toRow(v, seenAt))
  let sent = 0

  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize)
    const res = await fetch(`${cfg.url}/rest/v1/vacancies?on_conflict=source,source_id`, {
      method: 'POST',
      headers: headers(cfg.key, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify(batch),
    })
    if (!res.ok) {
      const body = await res.text()
      throw new Error(`Supabase upsert → HTTP ${res.status}: ${body.slice(0, 400)}`)
    }
    sent += batch.length
  }
  return sent
}

export interface ReadQuery {
  /** Рынок (по умолчанию 'cis'). */
  market?: Market
  /** Окно свежести в днях: берём вакансии с posted_at не старше стольки дней. */
  sinceDays: number
  /** Только с зарплатой (для медианы). По умолчанию false — все (для навыков). */
  withSalaryOnly?: boolean
}

/**
 * Прочитать вакансии из копилки по окну свежести. Пагинация постранично,
 * чтобы вытащить всё (PostgREST отдаёт максимум ~1000 за запрос).
 */
export async function readVacancies(query: ReadQuery): Promise<RawVacancy[]> {
  const cfg = config()
  if (!cfg) throw new VacancyStoreNotConfigured()

  const market = query.market ?? 'cis'
  const since = new Date(Date.now() - query.sinceDays * 86_400_000).toISOString()
  const pageSize = 1000
  const out: RawVacancy[] = []
  let offset = 0

  // Свежесть берём по posted_at; если его нет — по first_seen_at (когда мы увидели).
  const base =
    `${cfg.url}/rest/v1/vacancies` +
    `?select=*` +
    `&market=eq.${encodeURIComponent(market)}` +
    `&or=(posted_at.gte.${since},and(posted_at.is.null,first_seen_at.gte.${since}))` +
    `&order=posted_at.desc.nullslast`
  const withSalary = query.withSalaryOnly ? `&salary_usd=not.is.null` : ''

  for (;;) {
    const res = await fetch(`${base}${withSalary}`, {
      headers: headers(cfg.key, { Range: `${offset}-${offset + pageSize - 1}`, 'Range-Unit': 'items' }),
    })
    if (!res.ok) {
      const body = await res.text()
      throw new Error(`Supabase read → HTTP ${res.status}: ${body.slice(0, 400)}`)
    }
    const rows = (await res.json()) as (VacancyRow & { posted_at: string | null; first_seen_at: string })[]
    for (const r of rows) out.push(fromRow(r))
    if (rows.length < pageSize) break
    offset += pageSize
  }
  return out
}

/** Сколько всего вакансий в копилке (для диагностики). */
export async function countVacancies(): Promise<number> {
  const cfg = config()
  if (!cfg) throw new VacancyStoreNotConfigured()
  const res = await fetch(`${cfg.url}/rest/v1/vacancies?select=id`, {
    headers: headers(cfg.key, { Prefer: 'count=exact', Range: '0-0', 'Range-Unit': 'items' }),
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Supabase count → HTTP ${res.status}: ${body.slice(0, 400)}`)
  }
  // Точное число — в заголовке Content-Range: "0-0/<total>".
  const range = res.headers.get('content-range') || ''
  const total = range.split('/')[1]
  return total ? parseInt(total, 10) : 0
}
