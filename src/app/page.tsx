'use client'

import { Calculator, type Strings } from '@/components/Calculator'
import type { ProfessionView, SkillView } from '@/lib/view'

import copywriter from '@/data/copywriter.json'
import editor from '@/data/editor.json'
import uxEditor from '@/data/ux-editor.json'
import contentMarketer from '@/data/content-marketer.json'
import technicalWriter from '@/data/technical-writer.json'
import smm from '@/data/smm.json'
import targetolog from '@/data/targetolog.json'
import seo from '@/data/seo.json'

/**
 * Русская версия: рынок СНГ, рубли в месяц. Данные — витрина src/data/*.json
 * (npm run build-vitrina). Тексты — черновик на согласование Дине.
 */

// Порог показа — 5 вакансий (решение Дины 30.05.2026); до 30 — пометка «мало данных».
const MIN_SAMPLE = 5

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vitrina = any

function toView(d: Vitrina): ProfessionView | null {
  const r = d?.regions?.russia
  if (!r || !r.median_salary) return null
  const skills: SkillView[] = (d.skills ?? []).map((s: Vitrina) => ({
    id: s.id,
    name: s.name,
    frequency: s.frequency ?? 0,
    premium: s.premium ?? null,
  }))
  return {
    name: d.profession,
    p25: r.p25_salary,
    median: r.median_salary,
    p75: r.p75_salary,
    sample: r.vacancy_count,
    remoteShare: typeof r.remote_share === 'number' ? r.remote_share : null,
    skills,
    updatedAt: d.meta?.updated_at ?? '',
    windowDays: d.meta?.demand_window_days ?? 180,
    source: 'Hirify',
  }
}

const FILES: Array<[string, Vitrina]> = [
  ['copywriter', copywriter],
  ['editor', editor],
  ['ux-editor', uxEditor],
  ['content-marketer', contentMarketer],
  ['technical-writer', technicalWriter],
  ['smm', smm],
  ['targetolog', targetolog],
  ['seo', seo],
]

const professions = FILES.map(([key, d]) => ({
  key,
  name: d.profession as string,
  view: toView(d),
  sample: d?.regions?.russia?.vacancy_count ?? 0,
}))

const nbsp = '\u00A0'
function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}
const rub = (n: number) => `${n.toLocaleString('ru-RU')}${nbsp}₽`

const ru: Strings = {
  lang: 'ru',
  title: 'Digital Salary',
  subtitle: 'Сколько стоят навыки диджитал-специалиста',
  professionLabel: 'Профессия',
  marketLabel: 'Рынок: СНГ',
  otherMarket: { href: '/en', label: 'Мировой рынок · English' },
  rangeTitle: (n, m) => `Вилка рынка по ${n.toLocaleString('ru-RU')} вакансиям с${nbsp}зарплатой за последние ${m}${nbsp}${plural(m, 'месяц', 'месяца', 'месяцев')}`,
  low: 'Нижняя четверть',
  median: 'Середина рынка',
  high: 'Верхняя четверть',
  perPeriod: 'в месяц, как указано в вакансиях',
  remote: (pct) => `В ${pct}${nbsp}% вакансий можно работать удалённо`,
  skillsTitle: 'Какие навыки сколько стоят',
  skillsHint: 'Отметьте, что умеете. У каждого навыка видно, как часто его требуют и меняет ли он зарплату.',
  demand: (pct) => `Требуют в ${pct}${nbsp}% вакансий`,
  premiumUp: (pct) => `платят на ${pct}${nbsp}% больше`,
  premiumDown: (pct) => `платят на ${pct}${nbsp}% меньше`,
  noEffect: 'влияние на зарплату не подтверждено',
  resultTitle: 'С вашими навыками',
  resultNone: 'Отметьте навыки выше, и мы покажем, где вы на рынке.',
  resultNoVerified: 'Эти навыки нужны работодателям, но разницы в зарплате по ним не видно. Ориентир для вас — середина рынка.',
  resultRange: (low, high) => `Скорее всего от ${low} до ${high}`,
  resultBecause: (names) => `Учли навыки с подтверждённой надбавкой: ${names}`,
  growTitle: 'Что поднимает зарплату',
  growAllSelected: 'Все навыки с подтверждённой надбавкой у вас уже отмечены.',
  growEmpty:
    'У этой профессии пока ни один навык не прошёл проверку. Надбавку показываем, только когда разница в зарплате не случайна. Данные собираются каждый день.',
  insufficient: (n) => `По этой профессии пока ${n} вакансий с${nbsp}зарплатой. Цифры покажем от ${MIN_SAMPLE}.`,
  small: 'мало данных, цифра неточная',
  footer: (source, date) => `Данные: ${source}. Обновлено ${date}`,
  about: { href: '/about', label: 'Как мы считаем' },
  author: { href: '/author', label: 'Автор' },
  money: rub,
  date: (iso) => (iso ? new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : ''),
}

export default function Page() {
  return <Calculator professions={professions} strings={ru} roundTo={100} minSample={MIN_SAMPLE} />
}
