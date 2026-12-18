import { describe, it, expect } from 'vitest'
import { execSync } from 'child_process'

// Ошибка 18.12.2026: курс был зашит в разных файлах по-разному (95 и 90).
// Курс объявляется только в src/lib/fx.ts.
describe('курс валют задан в одном месте', () => {
  it('нигде, кроме src/lib/fx.ts, нет числового курса', () => {
    const out = execSync(
      `grep -rnE "(FX|fx|FX_USD_RUB|USD_RUB|usdRub)\\s*=\\s*[0-9]" src --include=*.ts --include=*.tsx || true`,
      { encoding: 'utf8' },
    )
    const offenders = out.split('\n').filter((l) => l && !l.startsWith('src/lib/fx.ts'))
    expect(offenders).toEqual([])
  })
})
