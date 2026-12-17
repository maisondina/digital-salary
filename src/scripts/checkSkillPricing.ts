/**
 * Самотест докрученной формулы цены навыка (calc/skillPricing.ts).
 * Чистая математика, без сети. Запуск: npm run test-pricing
 */
import {
  gradeLadderMultipliers,
  combineSkillPremiums,
  personalEstimate,
  COMBINE_CAP,
} from '../lib/calc/skillPricing'

let failed = 0
const ok = (name: string, cond: boolean, detail = '') => {
  console.log(`  ${cond ? '✅' : '❌'} ${name}${cond ? '' : `  ${detail}`}`)
  if (!cond) failed++
}
const near = (name: string, got: number, exp: number, tol = 1e-9) =>
  ok(name, Math.abs(got - exp) <= tol, `получили ${got}, ждали ${exp}`)

console.log('\n=== Множители уровней из грейд-лестницы ===')
{
  // Достаточно данных: jun 50 / mid 104 / sen 150 → 0.33 / 0.69 / 1.0
  const m = gradeLadderMultipliers({ junior: 50, middle: 104, senior: 150 }, { junior: 33, middle: 64, senior: 15 })
  near('basic = jun/sen', m.basic, 0.33)
  near('confident = mid/sen', m.confident, 0.69)
  near('expert = 1', m.expert, 1)
}
{
  // Тонкая полоса senior (n<8) → запасные 0.5/0.75/1.0
  const m = gradeLadderMultipliers({ junior: 50, middle: 104, senior: 150 }, { junior: 33, middle: 64, senior: 1 })
  ok('мало данных → запасные', m.basic === 0.5 && m.confident === 0.75 && m.expert === 1)
}

console.log('\n=== Комбинация навыков (убывающая отдача + потолок) ===')
{
  near('один навык НЕ ужимается', combineSkillPremiums([0.3]), 0.3)
  // 0.4 + 0.4×0.5 = 0.6
  near('два равных: убывающая отдача', combineSkillPremiums([0.4, 0.4]), 0.6)
  // сортировка по убыванию: 0.5 + 0.3×0.5 = 0.65
  near('порядок не важен (сортируется)', combineSkillPremiums([0.3, 0.5]), 0.65)
  // 0.7 + 0.35 + 0.175 = 1.225 → потолок 0.8
  near('большой набор упирается в потолок', combineSkillPremiums([0.7, 0.7, 0.7]), COMBINE_CAP)
  ok('отрицательные/нулевые игнорируются', combineSkillPremiums([0.2, -0.1, 0]) === 0.2)
}

console.log('\n=== Уровни ВСЕГДА двигают цифру (главный фикс) ===')
{
  // Тот же набор навыков, но выше уровни → больше итог, и НЕ упирается одинаково.
  const m = gradeLadderMultipliers({ junior: 50, middle: 104, senior: 150 }, { junior: 33, middle: 64, senior: 15 })
  const base = 90000
  const lowAll = personalEstimate(base, [{ premiumPct: 0.3, level: 'basic' }, { premiumPct: 0.51, level: 'basic' }], m)
  const midAll = personalEstimate(base, [{ premiumPct: 0.3, level: 'confident' }, { premiumPct: 0.51, level: 'confident' }], m)
  const hiAll = personalEstimate(base, [{ premiumPct: 0.3, level: 'expert' }, { premiumPct: 0.51, level: 'expert' }], m)
  ok('базовый < уверенный < эксперт', lowAll.total < midAll.total && midAll.total < hiAll.total,
    `${lowAll.total} / ${midAll.total} / ${hiAll.total}`)
  ok('итог округлён до 100 ₽', hiAll.total % 100 === 0)
  ok('эксперт-набор не упёрся в потолок (есть запас)', hiAll.upliftPct < COMBINE_CAP,
    `uplift ${hiAll.upliftPct.toFixed(3)}`)
  console.log(`     пример SMM(90k): база-уровни ${lowAll.total} / уверенные ${midAll.total} / эксперт ${hiAll.total}`)
}

console.log(failed === 0 ? '\n✅ Все проверки формулы цены навыка прошли.' : `\n❌ Провалено: ${failed}`)
process.exit(failed === 0 ? 0 : 1)
