/**
 * Пост-фильтр релевантности.
 *
 * Зачем: любой источник вакансий (Habr, Telegram, hh) на keyword-поиск
 * возвращает шум — вакансии, где наш термин упомянут в требованиях,
 * но сама роль другая. Например, по «SEO» в Habr приходит
 * Performance Marketing Manager со skills «SEO-стратегия». Без фильтра
 * наша SEO-медиана включит зарплаты маркетологов.
 *
 * Этот модуль — общий для всех источников. Не путать с keyword'ами
 * запроса к источнику (`PROFESSION_KEYWORDS`), здесь — пост-проверка
 * результата на «эта вакансия действительно про нашу профессию?».
 *
 * Тонкости:
 * - Сравнение регистронезависимое, по подстроке. «SEO», «seo-специалист»,
 *   «Middle SEO», «SEO/SMM» — все попадают в маркер `'seo'`.
 * - Порядок проверок: whitelist (titleAny) выигрывает над blacklist
 *   (titleNever). Гибридные роли «SEO/Performance Marketing» сохраняются.
 * - Skills рассматриваем только если по title неоднозначно.
 *
 * Расширение: маркеры лежат в `src/lib/sources/types.ts` →
 * `RELEVANCE_MARKERS`. Туда же добавляются маркеры для новых профессий.
 */

import type { RawVacancy } from '../sources/types'
import { RELEVANCE_MARKERS } from '../sources/types'

/** Решение фильтра + причина (для дебага/probe). */
export interface RelevanceVerdict {
  /** Оставить вакансию в выборке. */
  keep: boolean
  /** Почему именно так решили — для probe-скриптов и логов. */
  reason:
    | 'title-match' // прошла через titleAny
    | 'skills-match' // спасена skillsStrong
    | 'title-never' // выкинута по titleNever
    | 'no-match' // ни одного сигнала — выкинута
    | 'no-markers' // для профессии маркеры не настроены — пропускаем как есть
  /** Какой маркер сработал (если был один — какой именно). */
  matched?: string
}

/**
 * Регистронезависимая проверка подстроки. Не словами целиком — это
 * сознательно, чтобы «SEO-специалист» матчился маркером `seo`.
 */
function includesIgnoreCase(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle.toLowerCase())
}

/**
 * Проверить одну вакансию против маркеров её профессии.
 *
 * Если профессия отсутствует в `RELEVANCE_MARKERS` — возвращаем
 * `{ keep: true, reason: 'no-markers' }`. Это значит «фильтр не настроен,
 * не вмешиваемся». Так мы не блокируем добавление новой профессии до
 * того, как кто-то соберёт для неё маркеры.
 */
export function checkRelevance(vacancy: RawVacancy): RelevanceVerdict {
  const markers = RELEVANCE_MARKERS[vacancy.profession]
  if (!markers) {
    return { keep: true, reason: 'no-markers' }
  }

  const title = vacancy.title || ''

  // 1) titleAny — самый сильный сигнал, проверяем первым.
  for (const m of markers.titleAny) {
    if (includesIgnoreCase(title, m)) {
      return { keep: true, reason: 'title-match', matched: m }
    }
  }

  // 2) titleNever — жёсткие чужие роли. Срабатывает только если titleAny не дал ничего.
  for (const m of markers.titleNever) {
    if (includesIgnoreCase(title, m)) {
      return { keep: false, reason: 'title-never', matched: m }
    }
  }

  // 3) skillsStrong — спасение для редких формулировок заголовка.
  // Skills у Habr нормализованные («SEO-аудит сайтов»), сравниваем со
  // склейкой через ' | ' — substring сработает по любому из них.
  const skillsBlob = (vacancy.skills || []).join(' | ')
  for (const m of markers.skillsStrong) {
    if (includesIgnoreCase(skillsBlob, m)) {
      return { keep: true, reason: 'skills-match', matched: m }
    }
  }

  // 4) Ни одного сигнала — выкидываем.
  return { keep: false, reason: 'no-match' }
}

/**
 * Применить фильтр к массиву вакансий. Возвращает «прошли» и «отсеяны»,
 * чтобы можно было залогировать причины для отсеянных.
 */
export interface FilterReport {
  kept: RawVacancy[]
  dropped: Array<{ vacancy: RawVacancy; verdict: RelevanceVerdict }>
}

export function filterByRelevance(vacancies: RawVacancy[]): FilterReport {
  const kept: RawVacancy[] = []
  const dropped: FilterReport['dropped'] = []
  for (const v of vacancies) {
    const verdict = checkRelevance(v)
    if (verdict.keep) {
      kept.push(v)
    } else {
      dropped.push({ vacancy: v, verdict })
    }
  }
  return { kept, dropped }
}
