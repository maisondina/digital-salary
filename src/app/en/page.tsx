'use client'

import { Calculator, type Strings } from '@/components/Calculator'
import type { ProfessionView, SkillView } from '@/lib/view'
import intl from '@/data/intl.json'

/**
 * English version: international market, USD per year.
 * Data: src/data/intl.json (npx tsx src/scripts/buildIntl.ts).
 */

const MIN_SAMPLE = 5
const ORDER = ['copywriter', 'editor', 'ux-writer', 'content-marketer', 'technical-writer', 'smm', 'performance', 'seo']
const NAMES: Record<string, string> = {
  copywriter: 'Copywriter',
  editor: 'Editor',
  'ux-writer': 'UX writer',
  'content-marketer': 'Content marketer',
  'technical-writer': 'Technical writer',
  smm: 'Social media manager',
  performance: 'Performance / paid ads',
  seo: 'SEO specialist',
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
const data: Any = intl

const ACRONYMS = new Set(['ai', 'seo', 'cms', 'html', 'css', 'sql', 'ux', 'ui', 'b2b', 'b2c', 'saas', 'crm', 'ppc', 'aeo', 'geo', 'api', 'kpi', 'roi'])

function cap(s: string): string {
  const words = s.split(' ').map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w))
  const out = words.join(' ')
  return out.length ? out[0].toUpperCase() + out.slice(1) : out
}

function toView(key: string): ProfessionView | null {
  const p = data.professions?.[key]
  if (!p || !p.salary || p.salary.insufficient) return null
  const skills: SkillView[] = (p.skills ?? []).map((s: Any) => ({
    id: s.id,
    name: cap(s.name),
    frequency: s.frequency ?? 0,
    premium: s.premium ?? null,
  }))
  return {
    name: NAMES[key] ?? p.name,
    p25: p.salary.p25,
    median: p.salary.median,
    p75: p.salary.p75,
    sample: p.salary.sample,
    remoteShare: typeof p.remote_share === 'number' ? p.remote_share : null,
    skills,
    updatedAt: data.meta?.updated_at ?? '',
    windowDays: data.meta?.window_days ?? 180,
    source: (data.meta?.sources ?? []).join(', '),
  }
}

const professions = ORDER.map((key) => ({
  key,
  name: NAMES[key],
  view: toView(key),
  sample: data.professions?.[key]?.salary?.sample ?? 0,
}))

const usd = (n: number) => `$${n.toLocaleString('en-US')}`

const en: Strings = {
  lang: 'en',
  title: 'Digital Salary',
  subtitle: 'What digital skills are worth',
  professionLabel: 'Role',
  marketLabel: 'Market: international',
  otherMarket: { href: '/', label: 'CIS market · Русский' },
  rangeTitle: (n, m) => `Market range from ${n.toLocaleString('en-US')} USD job postings with pay, last ${m} months`,
  low: 'Lower quarter',
  median: 'Middle of the market',
  high: 'Upper quarter',
  perPeriod: 'per year, as posted',
  remote: (pct) => `${pct}% of postings allow remote work`,
  skillsTitle: 'What each skill is worth',
  skillsHint: 'Tick what you can do. Each skill shows how often employers ask for it and whether it changes pay.',
  demand: (pct) => `Asked for in ${pct}% of postings`,
  premiumUp: (pct) => `pays ${pct}% more`,
  premiumDown: (pct) => `pays ${pct}% less`,
  noEffect: 'no proven effect on pay',
  resultTitle: 'With your skills',
  resultNone: 'Tick your skills above to see where you stand.',
  resultNoVerified: 'Employers ask for these skills, but they make no proven difference to pay. Use the middle of the market as your benchmark.',
  resultRange: (low, high) => `Most likely between ${low} and ${high}`,
  resultBecause: (names) => `Counted skills with a proven premium: ${names}`,
  growTitle: 'What raises pay',
  growAllSelected: 'You have already ticked every skill with a proven premium.',
  growEmpty: 'No skill has passed the check for this role yet. We only show a premium when the pay gap is unlikely to be chance.',
  insufficient: (n) => `Only ${n} postings with pay in USD for this role so far. We show figures from ${MIN_SAMPLE}.`,
  small: 'small sample, figure is rough',
  footer: (source, date) => `Data: ${source}. Updated ${date}`,
  about: { href: '/en/about', label: 'How we calculate' },
  author: { href: '/author', label: 'Author' },
  money: usd,
  date: (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : ''),
}

export default function Page() {
  return (
    <div lang="en">
      <Calculator professions={professions} strings={en} roundTo={1000} minSample={MIN_SAMPLE} />
    </div>
  )
}
