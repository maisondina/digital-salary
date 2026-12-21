'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import data from '@/data/screen.json'
import { columns, fits, median, MIN_SAMPLE, nextSkills, paysLess, PERCENT_FROM, scaleFor, type MarketKey, type ProfessionData, type ScreenData } from '@/lib/screen'
import { TEXT, type Lang } from '@/lib/screenText'
import s from './SalaryScreen.module.css'

/**
 * Экран калькулятора v5, один на оба языка и оба рынка.
 * Правила Дины: мало текста, подписи не длиннее строки, процент без пробела,
 * непонятные слова («верхняя четверть») не пишем, недоказанное не показываем.
 */

const screen = data as unknown as ScreenData
const KEYS = ['copywriter', 'editor', 'ux-editor', 'content-marketer', 'technical-writer', 'smm', 'targetolog', 'seo']
const EMPTY: ProfessionData = { vacancies: 0, pay: [], skills: [], needs: [], levels: [] }
type Period = 'month' | 'year'
const OWN_PERIOD: Record<MarketKey, Period> = { ru: 'month', us: 'year' }
/** Уровни (джуниор, мидл, сеньор) скрыты: 18.12 Дина просила уровни не предлагать, ядро — навыки. */
const SHOW_LEVELS = false
/** У профессии без зарплат показываем, сколько платят в соседних. */
const NEAR: Record<string, string[]> = { 'ux-editor': ['technical-writer', 'editor', 'copywriter'] }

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

/** Точки-вакансии и ползунок поверх них. */
function DotScale({ pay, amount, onChange, label, short, spoken }: { pay: number[]; amount: number; onChange: (n: number) => void; label: string; short: (n: number) => string; spoken: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])

  const { max, step, ticks } = useMemo(() => scaleFor(pay), [pay])
  const H = 200
  const PAD = 14 // половина ширины бегунка: линия и бегунок совпадают по краям
  const inner = Math.max(0, width - PAD * 2)
  const x = (v: number) => PAD + (Math.min(v, max) / max) * inner

  // Каждая точка стоит у своей суммы: столбик шириной в одну точку, равные суммы
  // встают друг на друга. Берём самые крупные точки, при которых высокий столбик
  // помещается по высоте (раньше точки сводились в столбики по 25 тыс., и 30 000 ₽
  // стояли там же, где 40 000 ₽ — замечание Дины 21.12).
  const layout = useMemo(() => {
    let best = { r: 0, per: 1, bin: 0, cols: [] as number[][] }
    if (inner === 0) return best
    for (let r = 7; r >= 1.5; r -= 0.5) {
      const size = r * 2 + 1
      const n = Math.max(1, Math.floor(inner / size))
      const cols = columns(pay, max, n)
      const tallest = Math.max(1, ...cols.map((c) => c.length))
      if (tallest * size <= H - 12 || r === 1.5) {
        best = { r, per: 1, bin: inner / n, cols }
        break
      }
    }
    return best
  }, [pay, max, inner])
  const size = layout.r * 2 + 1

  const every = width > 0 && width < 480 && ticks.length > 5 ? 2 : 1
  return (
    <div ref={box} className={s.scale}>
      <svg width="100%" height={H + 30} aria-hidden>
        <line x1={PAD} x2={Math.max(PAD, width - PAD)} y1={H} y2={H} className={s.axis} />
        {layout.cols.map((col, i) =>
          col.map((v, j) => (
            <circle
              key={`${i}-${j}`}
              cx={PAD + i * layout.bin + (layout.bin - size * layout.per) / 2 + ((j % layout.per) + 0.5) * size}
              cy={H - 3 - layout.r - Math.floor(j / layout.per) * size}
              r={layout.r}
              className={v < amount ? s.dotOn : s.dot}
            />
          )),
        )}
        {width > 0 && ticks.filter((_, i) => i % every === 0).map((t) => (
          <text key={t} x={x(t)} y={H + 24} textAnchor={t === 0 ? 'start' : t === max ? 'end' : 'middle'} className={s.tick}>
            {short(t)}
          </text>
        ))}
        {width > 0 && (
          <g className={s.marker}>
            <line x1={x(amount)} x2={x(amount)} y1={0} y2={H} />
            <circle cx={x(amount)} cy={H} r={12} />
          </g>
        )}
      </svg>
      <input type="range" min={0} max={max} step={step} value={Math.min(amount, max)} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} aria-valuetext={spoken} />
    </div>
  )
}

function Bars({ rows }: { rows: Array<{ key: string; name: string; value: number; text: string; onClick?: () => void }> }) {
  const top = Math.max(1, ...rows.map((r) => r.value))
  return (
    <div className={s.bars}>
      {rows.map((r) => {
        const body = (
          <>
            <span>{r.name}</span>
            <span className={s.track}>
              <i style={{ width: `${(r.value / top) * 100}%` }} />
            </span>
            <b>{r.text}</b>
          </>
        )
        return r.onClick ? (
          <button key={r.key} type="button" className={s.bar} onClick={r.onClick}>
            {body}
          </button>
        ) : (
          <div key={r.key} className={s.bar}>
            {body}
          </div>
        )
      })}
    </div>
  )
}

export function SalaryScreen({ lang }: { lang: Lang }) {
  const t = TEXT[lang]
  const [role, setRole] = useState('copywriter')
  const [market, setMarket] = useState<MarketKey>(lang === 'ru' ? 'ru' : 'us')
  const [period, setPeriod] = useState<Period>(OWN_PERIOD[market])
  const [picked, setPicked] = useState<number | null>(null)
  // Навыки храним по именам: при смене профессии отмеченное не теряется.
  const [have, setHave] = useState<Set<string>>(new Set())

  // Профессия и рынок живут в адресе: ссылкой можно поделиться, а смена языка их сохраняет.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const r = q.get('role')
    const m = q.get('market')
    if (r && KEYS.includes(r)) setRole(r)
    if (m === 'ru' || m === 'us') {
      setMarket(m)
      setPeriod(OWN_PERIOD[m])
    }
  }, [])
  const open = (r: string, m: MarketKey) => {
    setRole(r)
    setMarket(m)
    setPicked(null)
    if (m !== market) setPeriod(OWN_PERIOD[m])
    window.history.replaceState(null, '', `?role=${r}&market=${m}`)
  }

  const d = screen.markets[market][role] ?? EMPTY
  const total = d.pay.length
  const enough = total >= MIN_SAMPLE
  const middle = median(d.pay)
  const amount = picked ?? middle
  const less = paysLess(d.pay, amount)

  const own = OWN_PERIOD[market]
  const inPeriod = (n: number) => (period === own ? n : period === 'year' ? n * 12 : n / 12)
  const money = (n: number) => t.money(Math.round(inPeriod(n) / 100) * 100, market)
  const short = (n: number) => t.short(inPeriod(n))
  const position = picked === null ? t.middle : less === 0 ? t.lowest : total >= PERCENT_FROM ? t.above(`${Math.round((less / total) * 100)}%`) : t.above(t.of(less, total))

  const chosen = new Set(d.skills.flatMap((k, i) => (have.has(k.name) ? [i] : [])))
  const fit = fits(d.needs, chosen)
  const next = nextSkills(d.needs, chosen, d.skills.length)
  const toggle = (name: string) =>
    setHave((prev) => {
      const n = new Set(prev)
      if (!n.delete(name)) n.add(name)
      return n
    })
  const near = (NEAR[role] ?? []).map((k) => ({ k, pay: screen.markets[market][k]?.pay ?? [] })).filter((x) => x.pay.length >= MIN_SAMPLE)

  return (
    <div className={s.page} lang={lang}>
      <header className={s.header}>
        <span className={s.logo}>Digital Salary</span>
        <nav className={s.segment} aria-label={t.language}>
          {(['ru', 'en'] as const).map((l) => (
            <Link key={l} href={{ pathname: l === 'ru' ? '/' : '/en', query: { role, market } }} aria-current={l === lang ? 'page' : undefined} hrefLang={l} title={l === 'ru' ? 'Русский' : 'English'}>
              {l === 'ru' ? 'Рус' : 'Eng'}
            </Link>
          ))}
        </nav>
      </header>

      <main>
        <h1 className={s.srOnly}>{t.title}</h1>
        <div className={s.controls}>
          <span className={s.select}>
            <select value={role} onChange={(e) => open(e.target.value, market)} aria-label={t.role}>
              {KEYS.map((k) => (
                <option key={k} value={k}>
                  {t.roles[k]}
                </option>
              ))}
            </select>
          </span>
          <Segment label={t.market} value={market} options={[['ru', t.russia], ['us', t.usa]]} onChange={(m) => open(role, m)} />
          {enough && <Segment label={t.period} value={period} options={[['month', t.month], ['year', t.year]]} onChange={setPeriod} />}
        </div>

        {enough ? (
          <section className={s.pay}>
            <div className={s.headline}>
              <div className={s.amount}>{money(amount)}</div>
              <div className={s.position} aria-live="polite">
                {position}
              </div>
            </div>
            <DotScale pay={d.pay} amount={amount} onChange={setPicked} label={t.slider} short={short} spoken={`${money(amount)}. ${position}`} />
            <p className={s.note}>
              {t.dots(total)}
              {total < PERCENT_FROM && <span className={s.few}>{t.few}</span>}
            </p>
          </section>
        ) : (
          <section className={s.noPay}>
            <div>
              <div className={s.amount}>{t.of(total, d.vacancies)}</div>
              <p className={s.position}>{t.noPay(d.vacancies)}</p>
              <div className={s.empties} aria-hidden>
                {Array.from({ length: d.vacancies }, (_, i) => (
                  <i key={i} className={i < total ? s.full : undefined} />
                ))}
              </div>
            </div>
            {near.length > 0 && (
              <div>
                <h2>{t.near}</h2>
                <Bars
                  rows={near
                    .map(({ k, pay }) => ({ key: k, name: t.roles[k], value: median(pay), text: t.money(median(pay), market), onClick: () => open(k, market) }))
                    .sort((a, b) => b.value - a.value)}
                />
              </div>
            )}
          </section>
        )}

        {d.skills.length >= 3 && (
          <section className={s.skills}>
            <div>
              <h2>{t.skills}</h2>
              <p className={s.note}>{t.order}</p>
              <div className={s.list}>
                {d.skills.map((k) => (
                  <button key={k.name} type="button" className={s.skill} aria-pressed={have.has(k.name)} onClick={() => toggle(k.name)}>
                    <span className={s.box} aria-hidden />
                    <span>{t.skill(k.name)}</span>
                    <span className={s.track}>
                      <i style={{ width: `${(k.count / d.needs.length) * 100}%` }} />
                    </span>
                    <b>{d.needs.length >= PERCENT_FROM ? `${Math.round((k.count / d.needs.length) * 100)}%` : t.of(k.count, d.needs.length)}</b>
                  </button>
                ))}
              </div>
            </div>
            <div className={s.fit}>
              <h2>{t.fitTitle}</h2>
              <div className={s.amount} aria-live="polite">
                {t.of(fit, d.needs.length)}
              </div>
              <div className={`${s.track} ${s.thick}`} aria-hidden>
                <i style={{ width: `${(fit / d.needs.length) * 100}%` }} />
              </div>
              <p className={s.note}>{t.fitNote}</p>
              {next.length > 0 && (
                <>
                  <h3>{t.next}</h3>
                  <div className={s.next}>
                    {next.map((n) => (
                      <button key={n.index} type="button" onClick={() => toggle(d.skills[n.index].name)}>
                        {t.skill(d.skills[n.index].name)} <b>+{n.gain}</b>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        {SHOW_LEVELS && d.levels.length >= 2 && (
          <section className={s.levels}>
            <h2>{t.levels}</h2>
            <Bars rows={d.levels.map((l) => ({ key: l.band, name: t.bands[l.band], value: l.median, text: money(l.median) }))} />
            <p className={s.note}>{t.levelsNote}</p>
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
