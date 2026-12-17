/**
 * Общий вызов OpenAI с structured output и ПОВТОРАМИ при сбоях.
 *
 * Зачем: при пачке запросов (нормализация 200 тегов, уровни сотни навыков)
 * OpenAI периодически отвечает 429 (слишком часто) или 5xx, и одиночный вызов
 * просто падает. Без повтора это превращалось в «ошибок 79» и тихо гасило
 * звёзды (ошибка → «уровень не указан»). Здесь — экспоненциальная пауза и
 * несколько попыток, чтобы временный лимит не терял данные.
 *
 * Используют: normalizeSkillsLLM, extractSkillLevel. Возвращает строку
 * message.content (JSON по схеме) — парсит уже вызывающая сторона.
 */

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Текущая модель (для кэш-ключей: смена модели = свежий расчёт). */
export function currentModel(): string {
  return process.env.OPENAI_MODEL || 'gpt-4o-mini'
}

export interface OpenAIRequest {
  apiKey: string
  system: string
  user: string
  schema: unknown
  model?: string
  timeoutMs?: number
  /** Сколько ПОВТОРОВ сверх первой попытки (по умолчанию 4). */
  retries?: number
}

export async function callOpenAIStructured(req: OpenAIRequest): Promise<string> {
  const { apiKey, system, user, schema } = req
  // Модель можно переопределить через .env.local: OPENAI_MODEL=gpt-4o
  // (сильнее и аккуратнее на тонких суждениях, но дороже). По умолчанию —
  // дешёвый gpt-4o-mini. Так можно сравнить качество без правок кода.
  const model = req.model ?? process.env.OPENAI_MODEL ?? 'gpt-4o-mini'
  const timeoutMs = req.timeoutMs ?? 30_000
  const retries = req.retries ?? 4

  let delay = 800 // мс, удваивается, потолок 8с
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(OPENAI_URL, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          response_format: { type: 'json_schema', json_schema: schema },
        }),
      })

      // Лимит/временный сбой сервера — ждём и пробуем ещё.
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await sleep(delay)
        delay = Math.min(delay * 2, 8000)
        continue
      }
      if (!res.ok) {
        const errBody = await res.text()
        throw new Error(`OpenAI ${res.status}: ${errBody.slice(0, 400)}`)
      }
      const data = await res.json()
      const content = data?.choices?.[0]?.message?.content
      if (typeof content !== 'string') {
        throw new Error(`Неожиданный ответ OpenAI: ${JSON.stringify(data).slice(0, 300)}`)
      }
      return content
    } catch (e) {
      // Таймаут/сетевой сбой — тоже повод повторить.
      const retriable = e instanceof Error && (e.name === 'AbortError' || /fetch|network|ECONN|socket/i.test(e.message))
      if (attempt < retries && retriable) {
        await sleep(delay)
        delay = Math.min(delay * 2, 8000)
        continue
      }
      throw e
    } finally {
      clearTimeout(timer)
    }
  }
}
