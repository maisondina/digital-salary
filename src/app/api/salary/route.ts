import { NextResponse } from 'next/server'
import * as fs from 'fs'
import * as path from 'path'

// Маппинг отображаемого имени профессии → имя JSON-файла витрины в src/data/.
// Витрину пишет `npm run build-vitrina` (computeProfession → JSON по методологии v2).
// Если файла нет — UI покажет «скоро добавим» (no_data). Это нормально для
// свежих профессий, по которым в копилке ещё нет накопленной выборки.
const PROFESSION_FILES: Record<string, string> = {
  'Копирайтер': 'copywriter.json',
  'Редактор': 'editor.json',
  'UX-редактор': 'ux-editor.json',
  'Контент-маркетолог': 'content-marketer.json',
  'Технический писатель': 'technical-writer.json',
  'SMM-специалист': 'smm.json',
  'Таргетолог': 'targetolog.json',
  'SEO-специалист': 'seo.json',
}

// Порог достоверности методологии v2 — MIN_MARKET_SAMPLE (см. marketStats.ts).
// Снижен 30 → 5 (30 мая 2026, решение Дины). Витрина уже несёт флаг `sufficient`,
// мы на него и опираемся; число дублируем для текста ошибки и обратной совместимости
// со старыми снимками без флага.
const MIN_VACANCIES = 5

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const profession = searchParams.get('profession') || 'Копирайтер'

  const filename = PROFESSION_FILES[profession]

  if (!filename) {
    return NextResponse.json(
      { success: false, error: `Неизвестная профессия: ${profession}` },
      { status: 400 }
    )
  }

  const filePath = path.join(process.cwd(), 'src', 'data', filename)

  if (!fs.existsSync(filePath)) {
    return NextResponse.json(
      {
        success: false,
        error: 'no_data',
        message: 'По этой профессии данные ещё собираются. Скоро добавим.',
      },
      { status: 404 }
    )
  }

  try {
    const fileContent = fs.readFileSync(filePath, 'utf-8')
    const data = JSON.parse(fileContent)

    const russia = data?.regions?.russia ?? {}
    const vacancyCount: number = russia.vacancy_count ?? 0
    // Доверяем флагу витрины, если он есть; иначе считаем по числу (старый снимок).
    const sufficient: boolean =
      typeof russia.sufficient === 'boolean' ? russia.sufficient : vacancyCount >= MIN_VACANCIES

    if (!sufficient) {
      return NextResponse.json(
        {
          success: false,
          error: 'insufficient_data',
          message:
            `По профессии «${profession}» собрано ${vacancyCount} вакансий с зарплатой, ` +
            `для расчёта медианы нужно минимум ${MIN_VACANCIES}. ` +
            `База обновляется — попробуйте позже.`,
          vacancyCount,
          required: MIN_VACANCIES,
        },
        { status: 200 }
      )
    }

    return NextResponse.json({ success: true, data })
  } catch (error) {
    console.error('Failed to read profession data:', error)
    return NextResponse.json(
      { success: false, error: 'read_error', message: 'Не удалось прочитать данные' },
      { status: 500 }
    )
  }
}
