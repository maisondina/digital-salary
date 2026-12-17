/**
 * Самотест фильтра зарплатных выбросов (filters/outliers.ts).
 * Чистая логика, без сети. Запуск: npm run test-outliers
 */
import type { RawVacancy } from '../lib/sources/types'
import { filterSalaryOutliers, ABS_SALARY_BOUNDS } from '../lib/filters/outliers'

let failed = 0
function ok(name: string, cond: boolean, detail = '') {
  console.log(`  ${cond ? '✅' : '❌'} ${name}${cond ? '' : `  ${detail}`}`)
  if (!cond) failed++
}

function mk(id: string, salaryUsd: number | null): RawVacancy {
  return {
    source: 'hirify',
    sourceId: id,
    profession: 'Тест',
    professionRaw: 'Тест',
    title: 'Тест',
    employer: 'X',
    salary: { from: null, to: null, currency: 'USD' },
    location: { city: null, country: 'RU', remote: false },
    skills: [],
    text: 'x'.repeat(200),
    url: null,
    postedAt: new Date(),
    fetchedAt: new Date(),
    salaryUsd,
    market: 'cis',
    grade: null,
  }
}

console.log('\n=== Фильтр зарплатных выбросов ===')

// Нормальный рынок СНГ ~ 600..1600 USD/мес + один мусор 90000 (≈8.5 млн ₽) + один «за еду» 30.
const normal = [600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1600].map((s, i) => mk(`n${i}`, s))
const trash = mk('trash', 90000) // годовая/опечатка
const peanuts = mk('peanut', 30) // ниже абсолютного минимума
const noSalary = mk('nosal', null) // без зарплаты — для спроса

{
  const { kept, dropped } = filterSalaryOutliers([...normal, trash, peanuts, noSalary])
  ok('мусор 90000 USD убран (абс. верх)', !kept.includes(trash) && dropped.includes(trash))
  ok('«за еду» 30 USD убран (абс. низ)', !kept.includes(peanuts) && dropped.includes(peanuts))
  ok('вакансия без зарплаты сохранена', kept.includes(noSalary))
  ok('нормальные 10 сохранены', normal.every((v) => kept.includes(v)), `оставлено ${kept.length}`)
  ok('абс. границы СНГ как заявлено', ABS_SALARY_BOUNDS.cis.min === 100 && ABS_SALARY_BOUNDS.cis.max === 12000)
}

// 3σ по логарифму: внутри абсолютных границ, но один резко выше остальных.
{
  const tight = [500, 520, 540, 560, 580, 600, 620, 640, 660, 680].map((s, i) => mk(`t${i}`, s))
  const spike = mk('spike', 11000) // в границах (<12000), но дикий относительно ~600
  const { kept, dropped } = filterSalaryOutliers([...tight, spike])
  ok('3σ-выброс внутри границ убран', !kept.includes(spike) && dropped.includes(spike))
  ok('плотная группа сохранена', tight.every((v) => kept.includes(v)))
}

// Мало точек (<8) — 3σ не включаем, режем только по абсолютным границам.
{
  const few = [600, 700, 90000].map((s, i) => mk(`f${i}`, s))
  const { kept, dropped } = filterSalaryOutliers(few)
  ok('при малой выборке абс.-фильтр работает', dropped.length === 1 && (dropped[0].salaryUsd as number) === 90000)
  ok('при малой выборке 3σ не трогает близкие', kept.length === 2)
}

console.log(failed === 0 ? '\n✅ Все проверки фильтра выбросов прошли.' : `\n❌ Провалено: ${failed}`)
process.exit(failed === 0 ? 0 : 1)
