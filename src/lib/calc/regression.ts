// Цены навыков «при прочих равных»: гребневая регрессия по логарифму зарплаты.
// ln(зарплата) = b0 + Σ b_j × навык_j + поправки на город.
// Навыки, которые встречаются в одних и тех же вакансиях, делят разницу в зарплате между собой,
// поэтому их цены можно перемножать без дополнительной поправки на пересечение.

export interface RegressionRow {
  salary: number
  skills: string[]
  townId: number
}

export interface SkillPremium {
  name: string
  count: number
  /** Прибавка к зарплате в долях: 0.12 = +12 % */
  premium: number
}

const MOSCOW = 4
const SPB = 14

/** Решение системы A·x = b методом Гаусса с выбором главного элемента. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r
    ;[M[c], M[p]] = [M[p], M[c]]
    const d = M[c][c]
    if (Math.abs(d) < 1e-12) continue
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = M[r][c] / d
      if (f === 0) continue
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]
    }
  }
  return M.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[n] / row[i]))
}

/**
 * @param rows вакансии с зарплатой и найденными навыками
 * @param skillNames навыки, которые оцениваем (уже отобранные по частоте)
 * @param lambda сила сглаживания: тянет цены редких навыков к нулю, чтобы 10–20 вакансий не давали случайных скачков
 */
export function skillPremiums(rows: RegressionRow[], skillNames: string[], lambda = 5): SkillPremium[] {
  const k = skillNames.length
  // признаки: [1, Москва, Петербург, навык_1 … навык_k]
  const p = 3 + k
  const XtX = Array.from({ length: p }, () => new Array(p).fill(0))
  const Xty = new Array(p).fill(0)

  for (const r of rows) {
    if (r.salary <= 0) continue
    const x = [1, r.townId === MOSCOW ? 1 : 0, r.townId === SPB ? 1 : 0, ...skillNames.map((s) => (r.skills.includes(s) ? 1 : 0))]
    const y = Math.log(r.salary)
    for (let i = 0; i < p; i++) {
      if (x[i] === 0) continue
      Xty[i] += x[i] * y
      for (let j = 0; j < p; j++) XtX[i][j] += x[i] * x[j]
    }
  }
  // сглаживаем только навыки: свободный член и города не трогаем
  for (let i = 3; i < p; i++) XtX[i][i] += lambda

  const beta = solve(XtX, Xty)
  return skillNames.map((name, j) => ({
    name,
    count: rows.filter((r) => r.skills.includes(name)).length,
    premium: Math.exp(beta[3 + j]) - 1,
  }))
}

/** 90-й перцентиль — потолок итоговой зарплаты в городе. */
export function percentile(values: number[], q: number): number {
  if (values.length === 0) return 0
  const s = [...values].sort((a, b) => a - b)
  const pos = (s.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return Math.round(s[lo] + (s[hi] - s[lo]) * (pos - lo))
}
