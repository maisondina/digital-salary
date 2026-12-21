'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import data from '@/data/screen.json'
import { MIN_SAMPLE, MIN_SKILL_PAY, PERCENT_FROM, paysLess, rangeOf, verdictOf, type MarketKey, type ProfessionData, type Range, type ScreenData } from '@/lib/screen'
import { TEXT, type Lang, type Text } from '@/lib/screenText'
import s from './SalaryScreen.module.css'

/**
 * Экран калькулятора v6 (21.12.2026), один на оба языка и обе страны.
 *
 * Путь человека (docs/screen-journey.md):
 * 1. «Сколько платят копирайтеру в России?» — заголовок и крупная вилка «обычно платят».
 * 2. «А это много или мало?» — шкала: синяя зона — половина вакансий, по бокам ниже
 *    и выше обычного, отметка середины.
 * 3. «А мне платят нормально?» — поле суммы: отметка «вы» на шкале и вердикт.
 * 4. «Что нужно уметь?» — навыки: что это, как часто просят, сколько платят в таких вакансиях.
 *
 * Правила Дины: мало текста, ничего не прыгает (высоты фиксированы), процент слитно,
 * недоказанного нет, профессии без данных не показываем.
 */

const screen = data as unknown as ScreenData
const KEYS = ['copywriter', 'editor', 'ux-editor', 'content-marketer', 'technical-writer', 'smm', 'targetolog', 'seo']
type Period = 'month' | 'year'
const OWN_PERIOD: Record<MarketKey, Period> = { ru: 'month', us: 'year' }

/** Профессии, по которым на рынке хватает зарплат. */
export function rolesWithData(market: MarketKey): string[] {
  return KEYS.filter((k) => (screen.markets[market][k]?.pay.length ?? 0) >= MIN_SAMPLE)
}

function Segment<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div className={s.segment} role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  )
}

/** Шкала: синяя зона — половина вакансий, светлые — ниже и выше обычного, отметка середины и «вы». */
function RangeBar({ r, you, t, short, youLabel }: { r: Range; you: number | null; t: Text; short: (n: number) => string; youLabel: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const lo = r.p10
  const hi = r.p90
  const pos = (v: number) => Math.min(100, Math.max(0, ((v - lo) / Math.max(1, hi - lo)) * 100))
  const a = pos(r.p25)
  const b = pos(r.p75)
  const m = pos(r.p50)
  // Подписи значений под шкалой: края и границы синей зоны. Ширину подписи оцениваем
  // по числу знаков; подпись, которая налезла бы на уже поставленную, не рисуем
  // (на узком экране первыми уступают края). Так «30 тыс.48 тыс.» не слипаются.
  const px = (p: number) => (p / 100) * width
  const extent = (at: number, text: string, align: 'start' | 'middle' | 'end'): [number, number] => {
    const w = text.length * 7.6 + 10
    const x = px(at)
    return align === 'start' ? [x, x + w] : align === 'end' ? [x - w, x] : [x - w / 2, x + w / 2]
  }
  const want = [
    { at: a, text: short(r.p25), align: 'middle' as const },
    { at: b, text: short(r.p75), align: 'middle' as const },
    { at: m, text: short(r.p50), align: 'middle' as const },
    { at: 0, text: short(lo), align: 'start' as const },
    { at: 100, text: short(hi), align: 'end' as const },
  ]
  const labels: typeof want = []
  for (const w of want) {
    if (width === 0) break
    const [l1, r1] = extent(w.at, w.text, w.align)
    if (l1 < 0 || r1 > width) continue
    if (labels.every((o) => {
      const [l2, r2] = extent(o.at, o.text, o.align)
      return r1 <= l2 || l1 >= r2
    })) labels.push(w)
  }
  // Название зоны пишем, только если оно целиком помещается в свою зону.
  const fitsZone = (pct: number, text: string) => px(pct) >= text.length * 7.4 + 8
  const youAt = you === null ? null : pos(you)
  return (
    <div ref={box} className={s.range}>
      <div className={s.zones} aria-hidden>
        <span style={{ width: `${a}%` }}>{fitsZone(a, t.zoneLow) ? t.zoneLow : ''}</span>
        <span style={{ width: `${b - a}%` }} className={s.usualZone}>
          {t.zoneUsual}
        </span>
        <span style={{ width: `${100 - b}%` }}>{fitsZone(100 - b, t.zoneHigh) ? t.zoneHigh : ''}</span>
      </div>
      <div className={s.bar} aria-hidden>
        <i className={s.low} style={{ width: `${a}%` }} />
        <i className={s.usual} style={{ left: `${a}%`, width: `${b - a}%` }} />
        <i className={s.high} style={{ left: `${b}%`, width: `${100 - b}%` }} />
        <i className={s.mid} style={{ left: `${m}%` }} />
        {youAt !== null && (
          <span className={s.you} style={{ left: `${youAt}%` }}>
            <em>{youLabel}</em>
          </span>
        )}
      </div>
      <div className={s.values} aria-hidden>
        {labels.map((l) => (
          <span key={l.at} style={{ left: `${l.at}%` }} data-align={l.align} data-mid={l.at === m || undefined}>
            {l.text}
          </span>
        ))}
      </div>
    </div>
  )
}

export function SalaryScreen({ lang }: { lang: Lang }) {
  const t = TEXT[lang]
  const [market, setMarket] = useState<MarketKey>(lang === 'ru' ? 'ru' : 'us')
  const [role, setRole] = useState('copywriter')
  // Период выбирает человек и он не сбрасывается при смене страны (ошибка v5).
  const [period, setPeriod] = useState<Period>(OWN_PERIOD[lang === 'ru' ? 'ru' : 'us'])
  const [typed, setTyped] = useState('')

  // Профессия, страна и период живут в адресе: ссылкой можно поделиться, смена языка их сохраняет.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const m = q.get('market')
    const mk: MarketKey = m === 'ru' || m === 'us' ? m : market
    const r = q.get('role')
    const p = q.get('period')
    setMarket(mk)
    if (r && rolesWithData(mk).includes(r)) setRole(r)
    if (p === 'month' || p === 'year') setPeriod(p)
    else if (m === 'ru' || m === 'us') setPeriod(OWN_PERIOD[m])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const roles = rolesWithData(market)
  const current = roles.includes(role) ? role : roles[0]
  const d: ProfessionData = screen.markets[market][current]
  const own = OWN_PERIOD[market]
  const scale = period === own ? 1 : period === 'year' ? 12 : 1 / 12
  const round = market === 'ru' ? 1000 : 500
  const r0 = useMemo(() => rangeOf(d.pay), [d])
  const r: Range = { p10: r0.p10 * scale, p25: r0.p25 * scale, p50: r0.p50 * scale, p75: r0.p75 * scale, p90: r0.p90 * scale }
  const money = (n: number) => t.money(Math.round(n / round) * round, market)
  const short = (n: number) => t.short(n, market)

  const amount = Number(typed.replace(/[^\d]/g, '')) || 0
  const you = amount > 0 ? amount : null
  const less = you === null ? 0 : paysLess(d.pay, you / scale)
  const share = d.pay.length >= PERCENT_FROM ? `${Math.round((less / d.pay.length) * 100)}%` : t.of(less, d.pay.length)
  const verdict = you === null ? null : verdictOf(r, you)
  const months = Math.round(screen.windowDays / 30.4)
  // Порог показа навыка из SKILLS.md: не меньше 5 упоминаний и 3% вакансий профессии.
  const shownSkills = d.skills.filter((k) => k.count >= 5 && k.count / Math.max(1, d.vacancies) >= 0.03)

  const sync = (next: { market?: MarketKey; role?: string; period?: Period }) => {
    const q = new URLSearchParams({ role: next.role ?? current, market: next.market ?? market, period: next.period ?? period })
    window.history.replaceState(null, '', `?${q}`)
  }
  const pickMarket = (m: MarketKey) => {
    setMarket(m)
    const keep = rolesWithData(m).includes(current) ? current : rolesWithData(m)[0]
    setRole(keep)
    sync({ market: m, role: keep })
  }

  return (
    <div className={s.page} lang={lang}>
      <header className={s.header}>
        <span className={s.logo}>Digital Salary</span>
        <nav className={s.segment} aria-label={t.language}>
          {(['ru', 'en'] as const).map((l) => (
            <Link key={l} href={{ pathname: l === 'ru' ? '/' : '/en', query: { role: current, market, period } }} aria-current={l === lang ? 'page' : undefined} hrefLang={l} title={l === 'ru' ? 'Русский' : 'English'}>
              {l === 'ru' ? 'Рус' : 'Eng'}
            </Link>
          ))}
        </nav>
      </header>

      <main>
        <div className={s.controls}>
          <span className={s.select}>
            <select
              value={current}
              onChange={(e) => {
                setRole(e.target.value)
                sync({ role: e.target.value })
              }}
              aria-label={t.role}
            >
              {roles.map((k) => (
                <option key={k} value={k}>
                  {t.roles[k]}
                </option>
              ))}
            </select>
          </span>
          <Segment label={t.market} value={market} options={[['ru', t.russia], ['us', t.usa]]} onChange={pickMarket} />
          <Segment
            label={t.period}
            value={period}
            options={[['month', t.month], ['year', t.year]]}
            onChange={(p) => {
              setPeriod(p)
              sync({ period: p })
            }}
          />
        </div>

        <section className={s.pay} aria-labelledby="pay-heading">
          <h1 id="pay-heading">{t.heading(current, market)}</h1>
          <div className={s.usualLabel}>{t.usual}</div>
          <div className={s.amount}>{t.range(market === 'ru' && lang === 'ru' ? (Math.round(r.p25 / round) * round).toLocaleString('ru-RU') : money(r.p25), money(r.p75))}</div>
          <div className={s.sub}>{t.perPeriod(period, money(r.p50))}</div>

          <RangeBar r={r} you={you} t={t} short={short} youLabel={t.you} />
          <p className={s.note}>{t.scaleNote}</p>

          <div className={s.check}>
            <label htmlFor="your-pay">{t.checkLabel}</label>
            <div className={s.checkRow}>
              <span className={s.input}>
                <input id="your-pay" inputMode="numeric" autoComplete="off" placeholder={t.checkPlaceholder} value={typed} onChange={(e) => {
                    const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 9)
                    setTyped(digits ? Number(digits).toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US') : '')
                  }} aria-describedby="your-verdict" />
                <span aria-hidden>{market === 'ru' ? '₽' : '$'}</span>
              </span>
              <div id="your-verdict" className={s.verdict} aria-live="polite">
                {verdict === null ? (
                  <span className={s.muted}>{t.checkEmpty}</span>
                ) : (
                  <>
                    <span className={s.pill} data-v={verdict}>
                      {verdict === 'low' ? t.verdictLow : verdict === 'high' ? t.verdictHigh : t.verdictUsual}
                    </span>
                    <span>{t.above(share)}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <p className={s.basis}>
            {t.basis(d.pay.length, months)}
            {d.pay.length < PERCENT_FROM && <span className={s.few}>{t.few}</span>}
          </p>
        </section>

        {shownSkills.length > 0 && (
          <section className={s.skills} aria-labelledby="skills-heading">
            <h2 id="skills-heading">{t.skillsTitle(current)}</h2>
            <div className={s.table} role="table">
              <div className={s.head} role="row">
                <span role="columnheader">{t.colSkill}</span>
                <span role="columnheader">{t.colFreq}</span>
                <span role="columnheader">{t.colPay}</span>
              </div>
              {shownSkills.map((k, _i, all) => {
                const top = Math.max(1, ...all.map((x) => x.count))
                const freq = Math.round((k.count / Math.max(1, d.vacancies)) * 100)
                const pay = typeof k.payMedian === 'number' && (k.payCount ?? 0) >= MIN_SKILL_PAY ? money(k.payMedian * scale) : '—'
                return (
                  <div key={k.name} className={s.row} role="row">
                    <span role="cell" className={s.name}>
                      <span>{t.skill(k.name)}</span>
                      <small>{t.meaning(k.name)}</small>
                    </span>
                    <span role="cell" className={s.freq}>
                      <span className={s.track} aria-hidden>
                        <i style={{ width: `${(k.count / top) * 100}%` }} />
                      </span>
                      <span className={s.num}>{freq}%</span>
                    </span>
                    <span role="cell" className={s.payCell}>
                      {pay}
                    </span>
                  </div>
                )
              })}
            </div>
            <p className={s.note}>{t.skillsNote(MIN_SKILL_PAY)}</p>
          </section>
        )}
      </main>

      <footer className={s.footer}>
        <span>{t.updated(screen.updatedAt)}</span>
        <Link href={lang === 'ru' ? '/about' : '/en/about'}>{t.about}</Link>
        <Link href="/author">{t.author}</Link>
        <a href="https://github.com/maisondina/digital-salary" target="_blank" rel="noopener noreferrer">
          GitHub
        </a>
      </footer>
    </div>
  )
}
