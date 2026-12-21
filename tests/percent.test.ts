import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Проценты пишем слитно: «39%». 18.12.2026 пробел перед % поставили вручную
 * в тексты экрана — замечание Дины 21.12. Проверяем все тексты интерфейса.
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|md)$/.test(f) ? [p] : []
  })
}

describe('проценты без пробела', () => {
  it('в текстах интерфейса нет пробела между числом или подстановкой и %', () => {
    const bad: string[] = []
    for (const f of [...files('src/app'), ...files('src/components'), 'src/lib/screenText.ts']) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/(\d|\}|nb\}|nbsp\})[ \u00A0]%|\$\{nb(sp)?\}%|\\u00A0%/.test(line)) bad.push(`${f}:${i + 1}: ${line.trim()}`)
        })
    }
    expect(bad).toEqual([])
  })
})
