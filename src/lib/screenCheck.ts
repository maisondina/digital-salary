import { median, MIN_SAMPLE, type ScreenData } from './screen'
import { SKILL_EN } from './screenText'

/** Ошибки внутри одного файла. */
export function validateScreen(d: ScreenData): string[] {
  const out: string[] = []
  for (const [m, roles] of Object.entries(d.markets)) {
    let shown = 0
    for (const [key, p] of Object.entries(roles)) {
      const at = `${m}/${key}`
      if (p.pay.length >= MIN_SAMPLE) shown++
      if (p.pay.some((x, i) => !(x > 0) || (i > 0 && x < p.pay[i - 1]))) out.push(`${at}: зарплаты не по возрастанию или не числа`)
      if (p.pay.length > p.vacancies || p.needs.length > p.vacancies) out.push(`${at}: зарплат или наборов навыков больше, чем вакансий`)
      if (p.needs.some((n) => n.some((i) => i < -1 || i >= p.skills.length))) out.push(`${at}: номер навыка вне списка`)
      for (const s of p.skills) if (/[а-яё]/i.test(s.name) && !SKILL_EN[s.name]) out.push(`${at}: нет английского имени у навыка «${s.name}»`)
    }
    if (shown < 5) out.push(`${m}: зарплаты есть только у ${shown} профессий`)
  }
  return out
}

/** Подозрительные скачки по сравнению с тем, что сейчас на сайте. */
export function compareScreens(prev: ScreenData, next: ScreenData): string[] {
  const out: string[] = []
  for (const [m, roles] of Object.entries(prev.markets)) {
    for (const [key, a] of Object.entries(roles)) {
      const b = next.markets[m as keyof ScreenData['markets']]?.[key]
      if (!b) {
        out.push(`${m}/${key}: профессия пропала`)
        continue
      }
      if (a.pay.length < 20) continue
      if (b.pay.length < a.pay.length * 0.6) out.push(`${m}/${key}: зарплат было ${a.pay.length}, стало ${b.pay.length}`)
      const change = median(b.pay) / median(a.pay)
      if (change < 0.7 || change > 1.4) out.push(`${m}/${key}: середина сдвинулась с ${median(a.pay)} до ${median(b.pay)}`)
    }
  }
  return out
}
