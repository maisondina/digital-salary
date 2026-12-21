/**
 * Проверка src/data/screen.json перед публикацией. Падает — сайт остаётся на прежних цифрах.
 * Сравнивает с версией из git HEAD: резкий скачок почти всегда означает сбой сбора, а не рынок.
 * Запуск: npx tsx src/scripts/checkScreen.ts
 */
import { execSync } from 'child_process'
import * as fs from 'fs'
import { compareScreens, validateScreen } from '../lib/screenCheck'
import type { ScreenData } from '../lib/screen'

const FILE = 'src/data/screen.json'
const next: ScreenData = JSON.parse(fs.readFileSync(FILE, 'utf-8'))
let prev: ScreenData | null = null
try {
  prev = JSON.parse(execSync(`git show HEAD:${FILE}`, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 }))
} catch {
  console.log('Прежней версии нет — сравнивать не с чем.')
}
const problems = [...validateScreen(next), ...(prev ? compareScreens(prev, next) : [])]
for (const p of problems) console.error('❌', p)
if (problems.length) process.exit(1)
console.log('✅ Данные экрана в порядке')
