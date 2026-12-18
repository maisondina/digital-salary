/**
 * КЛИКАБЕЛЬНЫЙ ПРОТОТИП калькулятора на реальных данных копилки — на дизайне
 * реального сайта (зеркало src/app/page.tsx: цифра слева, рамка удалёнки справа,
 * карточки навыков со звёздами и «+N ₽» на каждом уровне).
 *
 * Модель (по согласованию с Диной, 9 июня 2026):
 *  - СТАРТОВАЯ = логнормальный p25 профессии: exp(μ − 0.674·σ) на ln(зарплат).
 *    Самый устойчивый способ по бутстрэпу (см. diagStartCandidates.ts). Своя для
 *    каждой профессии. Это «нижняя часть рынка», с неё растём.
 *  - Каждый навык ДОБАВЛЯЕТ (в плюс): вклад на эксперте распределяет «потолок
 *    климба» (p90 − стартовая) по навыкам, вес = насколько навык связан с более
 *    высокой зарплатой (с полом, чтобы у всех был плюс). Уровни масштабируют
 *    вклад по реальной грейд-лестнице. Складывается аддитивно (в ₽, прозрачно).
 *  - Верх климба (все навыки на эксперте) = p90 рынка, выше не уедет.
 *  - Медиана показана как ориентир-метка «типичная по рынку».
 *  Подъём навыками — честно помеченный ОРИЕНТИР (данные не предсказывают точную
 *  цену навыка; якоря — стартовая/медиана/p90 — настоящие).
 *
 * Запуск: npx tsx src/scripts/buildPrototype.ts → prototype-calculator.html
 */
import { loadEnvLocal } from '../lib/env'
loadEnvLocal()
import * as fs from 'fs'
import * as path from 'path'
import { readVacancies } from '../lib/db/vacancyStore'
import { classifyProfession } from '../lib/extractors/classifyProfession'
import { lookupSkill } from '../lib/skills/catalog'
import { gradeBandOf } from '../lib/calc/gradeBands'
import { filterSalaryOutliers } from '../lib/filters/outliers'
import { gradeLadderMultipliers, type LevelMultipliers } from '../lib/calc/skillPricing'
import type { RawVacancy } from '../lib/sources/types'
import { USD_RUB } from '../lib/fx'

const FX = USD_RUB
const TOP_N = 9
const PROF_FILE: Record<string, string> = {
  'SMM-специалист': 'smm.json',
  Таргетолог: 'targetolog.json',
  'SEO-специалист': 'seo.json',
  Копирайтер: 'copywriter.json',
  Редактор: 'editor.json',
  'Контент-маркетолог': 'content-marketer.json',
}
const PROFS = Object.keys(PROF_FILE)

const sal = (v: RawVacancy) => v.salaryUsd as number
const hasSal = (v: RawVacancy) => typeof v.salaryUsd === 'number' && (v.salaryUsd as number) > 0
const sortNum = (xs: number[]) => [...xs].sort((a, b) => a - b)
const median = (xs: number[]) => quant(xs, 0.5)
const quant = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = sortNum(xs)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
const sd = (xs: number[]) => {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length)
}
// СТАРТОВАЯ: логнормальный p25
const startovaya = (xs: number[]) => {
  const logs = xs.filter((x) => x > 0).map(Math.log)
  return Math.exp(mean(logs) - 0.6745 * sd(logs))
}
const toRub100 = (usd: number) => Math.round((usd * FX) / 100) * 100

async function classifyAll(vacs: RawVacancy[]): Promise<RawVacancy[]> {
  const out: RawVacancy[] = []
  for (const v of vacs) {
    const r = await classifyProfession(
      { cacheKey: `${v.source}/${v.sourceId}`, title: v.title, text: v.text, skills: v.skills, grade: v.grade ?? null },
      { cacheOnly: true },
    )
    if (!r.profession) continue
    out.push({ ...v, profession: r.profession, skills: [...new Set(v.skills.map((s) => lookupSkill(s)?.name).filter(Boolean) as string[])] })
  }
  return out
}

function loadDescriptions(file: string): Map<string, { basic: string; confident: string; expert: string }> {
  const m = new Map<string, { basic: string; confident: string; expert: string }>()
  try {
    const j = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'src/data', file), 'utf-8'))
    for (const s of j.skills ?? []) {
      if (s.levels) m.set(s.name, { basic: s.levels.basic?.description ?? '', confident: s.levels.confident?.description ?? '', expert: s.levels.expert?.description ?? '' })
    }
  } catch {}
  return m
}

interface SkillOut {
  name: string
  icon: string
  freqPct: number
  valueExpert: number // ₽, вклад на эксперте
  desc: { basic: string; confident: string; expert: string }
}
interface ProfOut {
  name: string
  start: number
  median: number
  top: number
  salariedN: number
  remotePct: number
  mult: LevelMultipliers
  skills: SkillOut[]
}

async function main() {
  console.log('Читаю CIS 180д…')
  const raw = await readVacancies({ market: 'cis', sinceDays: 180, withSalaryOnly: false })
  const all = await classifyAll(raw)
  const byProf = new Map<string, RawVacancy[]>()
  for (const v of all) (byProf.get(v.profession) ?? byProf.set(v.profession, []).get(v.profession)!).push(v)

  const out: ProfOut[] = []
  for (const prof of PROFS) {
    const demand = byProf.get(prof)
    if (!demand) continue
    const salaried = filterSalaryOutliers(demand.filter(hasSal)).kept
    if (salaried.length < 10) continue
    const xs = salaried.map(sal)
    const start = startovaya(xs)
    const med = median(xs)
    const p90 = quant(xs, 0.9)
    const gap = Math.max(1, p90 - start)
    const remotePct = Math.round((demand.filter((v) => v.location.remote).length / demand.length) * 100)

    // грейд-лестница
    const band: Record<string, number[]> = { junior: [], middle: [], senior: [] }
    for (const v of salaried) {
      const b = gradeBandOf(v)
      if (b) band[b].push(sal(v))
    }
    const mult = gradeLadderMultipliers(
      { junior: median(band.junior), middle: median(band.middle), senior: median(band.senior) },
      { junior: band.junior.length, middle: band.middle.length, senior: band.senior.length },
    )

    // топ навыков по частоте + вклады
    const cnt = new Map<string, number>()
    for (const v of demand) for (const s of new Set(v.skills)) cnt.set(s, (cnt.get(s) ?? 0) + 1)
    const top = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP_N).map((t) => t[0])

    const floor = 0.05 * gap
    const rawW = top.map((s) => {
      const withS = median(salaried.filter((v) => v.skills.includes(s)).map(sal))
      return Math.max(floor, withS - start)
    })
    const sumW = rawW.reduce((a, b) => a + b, 0)
    const descMap = loadDescriptions(PROF_FILE[prof])

    const skills: SkillOut[] = top.map((name, i) => ({
      name,
      icon: lookupSkill(name)?.icon ?? '•',
      freqPct: Math.round(((cnt.get(name) ?? 0) / demand.length) * 100),
      valueExpert: toRub100((rawW[i] / sumW) * gap),
      desc: descMap.get(name) ?? { basic: '', confident: '', expert: '' },
    }))

    out.push({
      name: prof,
      start: toRub100(start),
      median: toRub100(med),
      top: toRub100(p90),
      salariedN: salaried.length,
      remotePct,
      mult,
      skills,
    })
    console.log(`  ${prof}: стартовая ${toRub100(start).toLocaleString('ru-RU')}₽ · медиана ${toRub100(med).toLocaleString('ru-RU')} · верх ${toRub100(p90).toLocaleString('ru-RU')} · удал. ${remotePct}% · n=${salaried.length}`)
  }

  fs.writeFileSync(path.join(process.cwd(), 'prototype-calculator.html'), renderHtml(out), 'utf-8')
  console.log(`\n✅ Прототип записан: prototype-calculator.html`)
}

function renderHtml(profs: ProfOut[]): string {
  const data = JSON.stringify(profs)
  return [
    '<!doctype html><html lang="ru"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Digital Salary — прототип</title>',
    '<style>',
    '*{box-sizing:border-box}body{margin:0;background:#f9fafb;color:#111827;font:16px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif}',
    '.bar{background:#fff;border-bottom:1px solid #e5e7eb;padding:14px 20px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px}',
    '.bar h1{font-size:18px;margin:0}.bar .s{font-size:13px;color:#6b7280}',
    'select{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:9px 12px;font-size:15px;color:#111827}',
    '.wrap{max-width:980px;margin:0 auto;padding:40px 20px 70px}',
    '.head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:24px;margin-bottom:40px}',
    '.big{font-size:64px;font-weight:800;letter-spacing:-1px;line-height:1;color:#111827}',
    '.head .l1{font-size:20px;color:#4b5563;margin-top:10px}.head .l2{font-size:14px;color:#6b7280;margin-top:4px}',
    '.head .ref{font-size:13px;color:#9ca3af;margin-top:8px}',
    '.remote{border:2px solid #e5e7eb;border-radius:14px;background:#fff;padding:16px 22px;text-align:center;flex:0 0 auto}',
    '.remote .p{font-size:48px;font-weight:800;line-height:1;color:#111827}.remote .c{font-size:13px;color:#6b7280;margin-top:8px}',
    '.hint{color:#2563eb;font-weight:600;font-size:17px;margin-top:8px}',
    'h2{font-size:22px;text-align:center;margin:0 0 24px}',
    '.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:18px}',
    '.card{border:2px solid #e5e7eb;background:#fff;border-radius:14px;padding:18px;transition:.15s}',
    '.card.on{border-color:#3b82f6;background:#eff6ff;box-shadow:0 4px 14px rgba(37,99,235,.10)}',
    '.crow{display:flex;align-items:center;gap:12px;margin-bottom:14px;cursor:pointer}.crow .ic{font-size:28px}',
    '.crow .nm{font-weight:600;font-size:17px}.crow .fr{font-size:12px;color:#9ca3af}',
    '.stars{display:flex;gap:6px}.star{cursor:pointer;font-size:30px;line-height:1;color:#e5e7eb;transition:.1s}.star.lit{color:#facc15}.star:hover{transform:scale(1.12)}',
    '.imp{margin-top:12px;font-weight:700;color:#16a34a;min-height:22px}',
    '.lvlname{margin-top:6px;font-size:13px;color:#6b7280;min-height:18px}',
    '.foot{margin-top:36px;border-top:1px solid #e5e7eb;padding-top:16px;color:#9ca3af;font-size:13px;text-align:center}',
    '</style></head><body>',
    '<div class="bar"><div><h1>Digital Salary</h1><div class="s">Калькулятор зарплат · прототип</div></div><select id="prof"></select></div>',
    '<div class="wrap">',
    '<div class="head"><div>',
    '<div class="big" id="num">—</div>',
    '<div class="l1">в месяц до вычета налогов</div>',
    '<div class="l2" id="sub"></div>',
    '<div class="ref" id="ref"></div>',
    '<div class="hint" id="hint">👇 Добавьте навыки, чтобы увидеть свою стоимость</div>',
    '</div>',
    '<div class="remote"><div class="p" id="rem">—</div><div class="c">работодателей<br>готовы к удалёнке</div></div>',
    '</div>',
    '<h2>Ваши навыки</h2><div class="grid" id="skills"></div>',
    '<div class="foot" id="foot"></div>',
    '</div><script>',
    'var DATA=' + data + ';',
    'var LV=["basic","confident","expert"];var LVRU={basic:"Базовый",confident:"Уверенный",expert:"Экспертный"};',
    'var state={};var fmt=function(n){return n.toLocaleString("ru-RU")};',
    'var sel=document.getElementById("prof");',
    'DATA.forEach(function(p,i){var o=document.createElement("option");o.value=i;o.textContent=p.name;sel.appendChild(o)});',
    'function P(){return DATA[+sel.value]}',
    'function reset(){state={};P().skills.forEach(function(s){state[s.name]={on:false,lvl:2}})}',
    'function impact(p,s){return Math.round(s.valueExpert*p.mult[LV[state[s.name].lvl]]/100)*100}',
    'function render(){var p=P();var box=document.getElementById("skills");box.innerHTML="";',
    ' p.skills.forEach(function(s){var st=state[s.name];var c=document.createElement("div");c.className="card"+(st.on?" on":"");',
    '  var row=document.createElement("div");row.className="crow";row.onclick=function(e){if(e.target.className.indexOf("star")>=0)return;st.on=!st.on;render()};',
    '  row.innerHTML="<span class=\\"ic\\">"+s.icon+"</span><div><div class=\\"nm\\">"+s.name+"</div><div class=\\"fr\\">"+s.freqPct+"% вакансий требуют</div></div>";',
    '  var stars=document.createElement("div");stars.className="stars";',
    '  for(var k=0;k<3;k++){(function(k){var z=document.createElement("span");z.className="star"+((st.on&&k<=st.lvl)?" lit":"");z.textContent="★";z.title=LVRU[LV[k]];z.onclick=function(){st.lvl=k;st.on=true;render()};stars.appendChild(z)})(k)}',
    '  var imp=document.createElement("div");imp.className="imp";imp.textContent=st.on?("+"+fmt(impact(p,s))+" ₽"):"";',
    '  var ln=document.createElement("div");ln.className="lvlname";ln.textContent=st.on?LVRU[LV[st.lvl]]:"";',
    '  c.appendChild(row);c.appendChild(stars);c.appendChild(imp);c.appendChild(ln);box.appendChild(c)});',
    ' calc()}',
    'function calc(){var p=P();var sum=0,nsel=0;p.skills.forEach(function(s){if(state[s.name].on){sum+=impact(p,s);nsel++}});',
    ' var total=Math.min(p.top, Math.round((p.start+sum)/100)*100);',
    ' document.getElementById("num").textContent=fmt(total)+" ₽";',
    ' document.getElementById("sub").textContent=nsel>0?"Ваша рыночная стоимость (ориентир)":("стартовая по профессии · нижняя часть рынка, по "+p.salariedN+" вакансиям");',
    ' document.getElementById("ref").textContent="ориентиры рынка: типичная (медиана) ~"+fmt(p.median)+" ₽ · верх ~"+fmt(p.top)+" ₽";',
    ' document.getElementById("rem").textContent=p.remotePct+"%";',
    ' document.getElementById("hint").style.display=nsel>0?"none":"block";',
    ' document.getElementById("foot").textContent="Стартовая считается как устойчивый нижний уровень рынка профессии; навыки поднимают цифру к верху рынка — это ориентир «в среднем», а не гарантия. Множители уровней ("+p.name+"): "+p.mult.basic+" / "+p.mult.confident+" / "+p.mult.expert+" (из грейд-лестницы)."}',
    'sel.onchange=function(){reset();render()};reset();render();',
    '</script></body></html>',
  ].join('\n')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
