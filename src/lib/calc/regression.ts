/**
 * Цена навыка через регрессию «при прочих равных» — методология v2.
 *
 * ── Зачем это вообще (на пальцах) ──────────────────────────────────────
 * Раньше цену навыка считали как «медиана зарплат с навыком минус медиана
 * без навыка». Проблема: навык вроде SQL чаще встречается у senior-вакансий,
 * которые платят больше НЕ из-за SQL, а из-за сеньорности. Разность медиан
 * приписывает навыку всё, что с ним «ездит в одной машине» (грейд, регион,
 * формат), и системно завышает цену.
 *
 * Регрессия решает это так: она смотрит на ВСЕ вакансии разом и оценивает,
 * сколько даёт КАЖДЫЙ фактор по отдельности, удерживая остальные равными.
 * То есть отвечает на вопрос «насколько навык поднимает зарплату у двух
 * вакансий, одинаковых во всём остальном — тот же грейд, регион, формат».
 *
 * ── Что под капотом ────────────────────────────────────────────────────
 * Это обычный метод наименьших квадратов (OLS, ordinary least squares).
 * Мы строим модель:
 *
 *     log(зарплата) = β0 + β1·[есть навык1] + β2·[есть навык2] + …
 *                        + (поправки на регион) + (поправка на удалёнку)
 *
 * - log (логарифм) берём, потому что надбавки на рынке мультипликативные
 *   («+15 %»), а не «всегда +20 000 ₽». В логарифме «+15 %» — это
 *   постоянное слагаемое, с которым линейная модель работает корректно.
 * - [есть навык] — это «дамми-переменная»: 1, если навык в вакансии есть,
 *   0, если нет. Коэффициент β при ней — на сколько в среднем выше log-
 *   зарплата у вакансий с навыком при прочих равных.
 * - Обратно из логарифма: надбавка в процентах = exp(β) − 1.
 *   Например β = 0.14 → exp(0.14) − 1 ≈ 0.15 → «+15 %».
 *
 * ── Когда показываем навык пользователю ────────────────────────────────
 * Только если надбавка СТАТИСТИЧЕСКИ ЗНАЧИМА: доверительный интервал не
 * пересекает ноль (мы уверены, что эффект не случаен), и по навыку набралось
 * ≥ 30 вакансий. Иначе — это шум, и мы навык не показываем (METHODOLOGY.md).
 *
 * Все зарплаты здесь — `salaryUsd` (готовая точка от Hirify), один рынок за
 * раз. Перевод процентов в рубли и округление — слой показа, не здесь.
 *
 * См. METHODOLOGY.md → «Цена навыка — через регрессию».
 */

import type { RawVacancy } from '../sources/types'

// ============================================================
// ПАРАМЕТРЫ (методология)
// ============================================================

/**
 * Порог показа навыка: по навыку должно быть ≥ столько вакансий.
 * Снижен 30 → 5 (2026-05-30, рекомендация Hirify/Игоря). ВАЖНО: даже при
 * count ≥ 5 навык покажется, ТОЛЬКО если надбавка статистически значима
 * (доверительный интервал не через ноль). На 5–20 вакансиях погрешность
 * обычно слишком велика, поэтому фактически навыки начнут показываться при
 * заметно большем объёме — порог 5 это не «гарантия показа», а нижняя
 * отсечка. См. METHODOLOGY.md → «Пороги мало данных».
 */
export const MIN_SKILL_SAMPLE = 5

/**
 * Минимум вакансий, при котором навык вообще попадает в модель как фактор.
 * Ниже — дамми почти всегда нули, столбец нестабилен и портит инверсию
 * матрицы. Совпадает с порогом показа.
 */
export const MIN_SKILL_INCLUDE = 5

/**
 * Критическое значение для 95 %-значимости. Берём нормальное приближение
 * 1.96 (при наших выборках в десятки-сотни вакансий разница с точным
 * t-распределением пренебрежима). Если |t| > 1.96 — эффект значим.
 */
const Z_95 = 1.96

// ============================================================
// МАТРИЧНАЯ АЛГЕБРА (минимум, без внешних библиотек)
// ============================================================
//
// Нам нужны: транспонирование, умножение и инверсия матрицы. Реализуем
// руками — зависимостей в проекте нет, а размеры маленькие (десятки
// столбцов), так что производительность не проблема.

type Matrix = number[][]
type Vector = number[]

function transpose(a: Matrix): Matrix {
  const rows = a.length
  const cols = a[0]?.length ?? 0
  const out: Matrix = Array.from({ length: cols }, () => new Array(rows).fill(0))
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) out[j][i] = a[i][j]
  }
  return out
}

function matMul(a: Matrix, b: Matrix): Matrix {
  const n = a.length
  const m = b[0].length
  const inner = b.length
  const out: Matrix = Array.from({ length: n }, () => new Array(m).fill(0))
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < inner; k++) {
      const aik = a[i][k]
      if (aik === 0) continue
      for (let j = 0; j < m; j++) out[i][j] += aik * b[k][j]
    }
  }
  return out
}

function matVec(a: Matrix, x: Vector): Vector {
  const n = a.length
  const out = new Array(n).fill(0)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let j = 0; j < x.length; j++) s += a[i][j] * x[j]
    out[i] = s
  }
  return out
}

/**
 * Инверсия квадратной матрицы методом Гаусса–Жордана с выбором ведущего
 * элемента по столбцу (partial pivoting — для численной устойчивости).
 * Возвращает null, если матрица вырождена (близка к необратимой) — это
 * сигнал «регрессия не сошлась», тогда вызывающий код откатывается на
 * запасной грубый метод (разность медиан).
 */
function invert(src: Matrix): Matrix | null {
  const n = src.length
  // Рабочая копия + единичная матрица справа: [A | I] → [I | A⁻¹].
  const a: Matrix = src.map((row, i) => {
    const ident = new Array(n).fill(0)
    ident[i] = 1
    return [...row, ...ident]
  })

  for (let col = 0; col < n; col++) {
    // 1) Находим строку с максимальным по модулю элементом в текущем столбце.
    let pivotRow = col
    let pivotVal = Math.abs(a[col][col])
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(a[r][col])
      if (v > pivotVal) {
        pivotVal = v
        pivotRow = r
      }
    }
    // Ведущий элемент почти ноль → матрица вырождена.
    if (pivotVal < 1e-12) return null
    // 2) Переставляем строки, чтобы ведущий элемент встал на диагональ.
    if (pivotRow !== col) {
      const tmp = a[pivotRow]
      a[pivotRow] = a[col]
      a[col] = tmp
    }
    // 3) Нормируем ведущую строку.
    const pivot = a[col][col]
    for (let j = 0; j < 2 * n; j++) a[col][j] /= pivot
    // 4) Обнуляем текущий столбец во всех остальных строках.
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const factor = a[r][col]
      if (factor === 0) continue
      for (let j = 0; j < 2 * n; j++) a[r][j] -= factor * a[col][j]
    }
  }

  // Правая половина теперь — обратная матрица.
  return a.map((row) => row.slice(n))
}

// ============================================================
// РЕЗУЛЬТАТ
// ============================================================

export interface SkillPremium {
  /** Каноническое имя навыка (как в данных). */
  skill: string
  /** Сколько вакансий выборки содержат навык. */
  count: number
  /** Надбавка в долях: 0.15 = +15 %. Это exp(β) − 1. */
  pct: number
  /** Нижняя граница 95 %-доверительного интервала (доли). */
  pctLow: number
  /** Верхняя граница 95 %-доверительного интервала (доли). */
  pctHigh: number
  /** t-статистика (β / стандартная ошибка). |t| > 1.96 → значимо. */
  tStat: number
  /**
   * Показывать ли навык пользователю: интервал не пересекает ноль (значим)
   * И count ≥ MIN_SKILL_SAMPLE. Незначимые/редкие — это шум.
   */
  significant: boolean
  /** Сколько разных работодателей в вакансиях с навыком. */
  employers: number
  /** Двусторонний p по t (нормальное приближение). */
  pValue: number
  /** q-значение Бенджамини–Хохберга по всем навыкам этого прогона. */
  qValue: number
}

/** Порог доли ложных открытий для показа надбавки. */
export const FDR_Q = 0.1
/** Минимум разных работодателей у навыка, чтобы показать надбавку. */
export const MIN_SKILL_EMPLOYERS = 15

/** Φ(x) — функция стандартного нормального распределения (Abramowitz–Stegun 7.1.26). */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * z)
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-z * z)
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2
}

export function twoSidedP(t: number): number {
  return 2 * (1 - normCdf(Math.abs(t)))
}

/** q-значения Бенджамини–Хохберга в исходном порядке. */
export function benjaminiHochberg(ps: number[]): number[] {
  const m = ps.length
  const order = ps.map((p, i) => [p, i] as const).sort((a, b) => a[0] - b[0])
  const q = new Array<number>(m).fill(1)
  let prev = 1
  for (let r = m - 1; r >= 0; r--) {
    const [p, i] = order[r]
    prev = Math.min(prev, (p * m) / (r + 1))
    q[i] = Math.min(1, prev)
  }
  return q
}

export interface RegressionResult {
  /** false — регрессия не сошлась (мало данных / вырожденная матрица). */
  ok: boolean
  /** Причина, если ok = false. */
  reason?: string
  /** Сколько вакансий вошло в модель. */
  n: number
  /** Сколько предикторов (включая свободный член β0). */
  k: number
  /** Надбавки по навыкам, отсортированы по частоте (популярные сверху). */
  premiums: SkillPremium[]
}

// ============================================================
// ПОСТРОЕНИЕ МОДЕЛИ
// ============================================================

function normalizeSkill(s: string): string {
  return s.trim().toLowerCase()
}

interface BuildOptions {
  /** Структурный порог включения навыка в модель. По умолчанию MIN_SKILL_INCLUDE. */
  includeMin?: number
  /** Порог показа навыка пользователю. По умолчанию MIN_SKILL_SAMPLE. */
  reportMin?: number
  /** Минимум разных работодателей у навыка для показа. По умолчанию MIN_SKILL_EMPLOYERS. */
  minEmployers?: number
  /** Учитывать ли регион (страну) как поправку. По умолчанию true. */
  useRegion?: boolean
  /** Учитывать ли формат (удалёнка) как поправку. По умолчанию true. */
  useRemote?: boolean
  /**
   * Дополнительные категориальные поправки (профессия, грейд, рынок и т.п.).
   * Каждая функция возвращает категорию вакансии (или null). Для каждой строятся
   * дамми-столбцы (самая частая категория — база). Это позволяет считать
   * надбавку навыка по ОБЪЕДИНЁННОЙ выборке (все профессии/рынки разом),
   * не приписывая навыку влияние профессии/грейда/рынка. См. SKILL_PRICING_IDEAS.md.
   */
  extraControls?: Array<(v: RawVacancy) => string | null>
}

/**
 * Посчитать надбавки за навыки регрессией по одной выборке (один рынок,
 * при желании — одна грейдовая полоса).
 *
 * Вход: массив вакансий с заполненным `salaryUsd` (> 0), `skills`,
 * `location.country`, `location.remote`. Грейд здесь НЕ контролируем —
 * для грейдовых полос вызывается отдельно по каждой полосе (см. byGrade).
 */
export function skillPremiums(
  vacancies: RawVacancy[],
  options: BuildOptions = {},
): RegressionResult {
  const includeMin = options.includeMin ?? MIN_SKILL_INCLUDE
  const reportMin = options.reportMin ?? MIN_SKILL_SAMPLE
  const minEmployers = options.minEmployers ?? MIN_SKILL_EMPLOYERS
  const useRegion = options.useRegion ?? true
  const useRemote = options.useRemote ?? true

  // 1) Оставляем только вакансии с валидной зарплатой в USD.
  const rows = vacancies.filter(
    (v) => typeof v.salaryUsd === 'number' && Number.isFinite(v.salaryUsd) && (v.salaryUsd as number) > 0,
  )
  const n = rows.length
  if (n < includeMin * 2) {
    return { ok: false, reason: `мало вакансий (${n})`, n, k: 0, premiums: [] }
  }

  // 2) Считаем частоту каждого навыка и выбираем канонические написания.
  const skillCount = new Map<string, number>()
  const skillSamples = new Map<string, Map<string, number>>() // ключ → {написание → счётчик}
  const rowSkills: Array<Set<string>> = []
  // Разные работодатели у навыка: 39 вакансий от 22 компаний — не 39 независимых наблюдений.
  // Вакансия без работодателя считается отдельным работодателем.
  const skillEmployers = new Map<string, Set<string>>()
  for (const v of rows) {
    const set = new Set<string>()
    for (const raw of v.skills) {
      const key = normalizeSkill(raw)
      if (!key) continue
      set.add(key)
      const samples = skillSamples.get(key) ?? new Map<string, number>()
      samples.set(raw, (samples.get(raw) ?? 0) + 1)
      skillSamples.set(key, samples)
    }
    for (const key of set) {
      skillCount.set(key, (skillCount.get(key) ?? 0) + 1)
      const emps = skillEmployers.get(key) ?? new Set<string>()
      emps.add(v.employer ? v.employer.trim().toLowerCase() : `?${v.source}/${v.sourceId}`)
      skillEmployers.set(key, emps)
    }
    rowSkills.push(set)
  }

  // Навыки-предикторы: встречаются достаточно часто, но не у всех подряд
  // (если навык есть в каждой вакансии — его дамми равна единице везде и
  // совпадает со свободным членом → вырожденность; исключаем).
  const skillKeys: string[] = []
  for (const [key, count] of skillCount) {
    if (count >= includeMin && count <= n - includeMin) skillKeys.push(key)
  }

  // 3) Готовим поправочные столбцы — регион и формат.
  //    Регион: берём страны, встречающиеся достаточно часто; самую частую
  //    делаем «базой» (reference) и НЕ добавляем для неё столбец — иначе
  //    линейная зависимость со свободным членом (dummy trap).
  const regionKeys: string[] = []
  if (useRegion) {
    const countryCount = new Map<string, number>()
    for (const v of rows) {
      const c = v.location.country
      if (c) countryCount.set(c, (countryCount.get(c) ?? 0) + 1)
    }
    const eligible = [...countryCount.entries()]
      .filter(([, c]) => c >= includeMin && c <= n - includeMin)
      .sort((a, b) => b[1] - a[1])
      .map(([code]) => code)
    // Самую частую страну — в базу, остальные → столбцы.
    if (eligible.length >= 2) regionKeys.push(...eligible.slice(1))
  }

  // Формат: дамми «удалёнка», только если оба значения встречаются заметно.
  let useRemoteCol = false
  if (useRemote) {
    let remoteN = 0
    for (const v of rows) if (v.location.remote) remoteN++
    if (remoteN >= includeMin && remoteN <= n - includeMin) useRemoteCol = true
  }

  // 3b) Доп. категориальные поправки (профессия/грейд/рынок) — из options.
  //     Самую частую категорию делаем базой (reference), остальные → столбцы.
  const controlSpecs: Array<{ accessor: (v: RawVacancy) => string | null; cats: string[] }> = []
  for (const accessor of options.extraControls ?? []) {
    const cnt = new Map<string, number>()
    for (const v of rows) {
      const c = accessor(v)
      if (c) cnt.set(c, (cnt.get(c) ?? 0) + 1)
    }
    const eligible = [...cnt.entries()]
      .filter(([, c]) => c >= includeMin && c <= n - includeMin)
      .sort((a, b) => b[1] - a[1])
      .map(([cat]) => cat)
    if (eligible.length >= 2) controlSpecs.push({ accessor, cats: eligible.slice(1) })
  }
  const controlColsTotal = controlSpecs.reduce((s, c) => s + c.cats.length, 0)

  // 4) Собираем матрицу X и вектор y = log(зарплата).
  //    Столбцы: [1] + [навыки] + [регионы] + [удалёнка] + [поправки-категории].
  const colSkillStart = 1
  const colRegionStart = colSkillStart + skillKeys.length
  const colRemote = colRegionStart + regionKeys.length
  const colControlStart = colRemote + (useRemoteCol ? 1 : 0)
  const k = colControlStart + controlColsTotal

  const X: Matrix = []
  const y: Vector = []
  for (let i = 0; i < n; i++) {
    const v = rows[i]
    const row = new Array(k).fill(0)
    row[0] = 1 // свободный член
    const sset = rowSkills[i]
    for (let s = 0; s < skillKeys.length; s++) {
      if (sset.has(skillKeys[s])) row[colSkillStart + s] = 1
    }
    for (let r = 0; r < regionKeys.length; r++) {
      if (v.location.country === regionKeys[r]) row[colRegionStart + r] = 1
    }
    if (useRemoteCol && v.location.remote) row[colRemote] = 1
    let off = colControlStart
    for (const spec of controlSpecs) {
      const cat = spec.accessor(v)
      const idx = cat ? spec.cats.indexOf(cat) : -1
      if (idx >= 0) row[off + idx] = 1
      off += spec.cats.length
    }
    X.push(row)
    y.push(Math.log(v.salaryUsd as number))
  }

  // Нужно хотя бы на несколько строк больше, чем предикторов, иначе модель
  // переопределена и стандартные ошибки бессмысленны.
  if (n <= k + 2) {
    return { ok: false, reason: `предикторов (${k}) слишком много для ${n} вакансий`, n, k, premiums: [] }
  }

  // 5) OLS: β = (XᵀX)⁻¹ Xᵀy.
  const Xt = transpose(X)
  const XtX = matMul(Xt, X)
  const XtXinv = invert(XtX)
  if (!XtXinv) {
    return { ok: false, reason: 'вырожденная матрица (коллинеарные навыки)', n, k, premiums: [] }
  }
  const Xty = matVec(Xt, y)
  const beta = matVec(XtXinv, Xty)

  // 6) Остатки и дисперсия ошибки → стандартные ошибки коэффициентов.
  //    resid = y − Xβ; σ² = Σresid² / (n − k); Var(β) = σ²·(XᵀX)⁻¹;
  //    se(βi) = √Var(β)_ii.
  const fitted = matVec(X, beta)
  let rss = 0
  for (let i = 0; i < n; i++) {
    const e = y[i] - fitted[i]
    rss += e * e
  }
  const dof = n - k
  const sigma2 = rss / dof

  // 7) Собираем результат по навыкам.
  const premiums: SkillPremium[] = []
  for (let s = 0; s < skillKeys.length; s++) {
    const col = colSkillStart + s
    const b = beta[col]
    const variance = sigma2 * XtXinv[col][col]
    const se = variance > 0 ? Math.sqrt(variance) : 0
    const t = se > 0 ? b / se : 0
    const lowBeta = b - Z_95 * se
    const highBeta = b + Z_95 * se
    const key = skillKeys[s]
    const count = skillCount.get(key) ?? 0

    // Каноническое написание — самое частое исходное.
    const samples = skillSamples.get(key)
    let name = key
    let bestN = -1
    if (samples) {
      for (const [sample, c] of samples) {
        if (c > bestN) {
          bestN = c
          name = sample
        }
      }
    }

    const employers = skillEmployers.get(key)?.size ?? 0
    // Предварительно; окончательное решение — после поправки на множественность (ниже).
    const significant = Math.abs(t) > Z_95 && count >= reportMin

    premiums.push({
      employers,
      pValue: twoSidedP(t),
      qValue: 1,
      skill: name,
      count,
      pct: Math.exp(b) - 1,
      pctLow: Math.exp(lowBeta) - 1,
      pctHigh: Math.exp(highBeta) - 1,
      tStat: t,
      significant,
    })
  }

  // Поправка на множественность: проверяем сразу десятки навыков, и при
  // пороге p < 0,05 один-два «значимых» почти неизбежно выпадут случайно.
  // Бенджамини–Хохберг: показываем навык, только если q ≤ FDR_Q, и надбавка
  // подтверждена у ≥ MIN_SKILL_EMPLOYERS разных работодателей.
  const qs = benjaminiHochberg(premiums.map((p) => p.pValue))
  premiums.forEach((p, i) => {
    p.qValue = qs[i]
    p.significant = p.significant && p.qValue <= FDR_Q && p.employers >= minEmployers
  })

  // Сортируем по частоте — популярные навыки сверху (как в методологии).
  premiums.sort((a, b) => b.count - a.count)

  return { ok: true, n, k, premiums }
}

// ============================================================
// ПЕРЕВОД НАДБАВКИ В РУБЛИ (для слоя показа)
// ============================================================

/**
 * Перевести процентную надбавку в рубли от заданной базы.
 *
 * Регрессия даёт надбавку в процентах (она безразмерна — не зависит от
 * валюты). Чтобы показать «+12 000 ₽», умножаем процент на базовую зарплату
 * соответствующей полосы (в рублях). Базу в рубли переводит слой показа по
 * актуальному курсу — сюда она приходит уже в рублях.
 *
 *   рубли = pct × базаРуб
 */
export function premiumToRubles(pct: number, baseRub: number): number {
  return pct * baseRub
}

// экспорт для тестов
export const __test = { transpose, matMul, matVec, invert }
