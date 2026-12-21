/**
 * Навыки из текста англоязычной вакансии. У вакансий Himalayas, Greenhouse, Lever
 * и Ashby почти нет тегов, зато есть полный текст. Ищем однозначные выражения:
 * просто «AI» не считаем — так пишут про саму компанию, а не про требования.
 * Имена — из словаря catalog.ts, чтобы рынки говорили на одном языке.
 */
const PATTERNS: Array<[string, RegExp]> = [
  ['Работа с ИИ', /\b(ai[- ](powered )?(tools?|writing|assisted|workflows?|content)|generative ai|gen ?ai|chatgpt|claude|midjourney|llms?|prompt(ing| engineering))\b/i],
  ['SEO', /\bseo\b|search engine optimi[sz]ation/i],
  ['Email-маркетинг', /\bemail (marketing|campaigns?|copy|newsletters?|sequences?)\b|\bnewsletters?\b|\bmailchimp\b|\bklaviyo\b/i],
  ['Контент-стратегия', /\bcontent strateg(y|ies)\b/i],
  ['Контент-маркетинг', /\bcontent marketing\b/i],
  ['Ведение соцсетей', /\bsocial (media|channels|content)\b/i],
  ['Копирайтинг', /\bcopy ?writing\b|\bwrit(e|ing) (\w+ )?copy\b/i],
  ['Редактура', /\bcopy[- ]?edit(ing)?\b|\bproof ?read(ing)?\b|\bediting\b/i],
  ['Контент-менеджмент', /\bcms\b|\bwordpress\b|\bcontent management system/i],
  ['Аналитика', /\bgoogle analytics\b|\bga4\b|\bweb analytics\b|\blooker\b|\btableau\b/i],
  ['Видеомонтаж', /\bvideo editing\b|\bedit(ing)? videos?\b|\bcapcut\b|\bpremiere pro\b|\bfinal cut\b/i],
  ['Figma', /\bfigma\b/i],
  ['Google Ads', /\bgoogle ads\b|\badwords\b/i],
  ['Таргет в Meta', /\bmeta ads\b|\bfacebook ads\b|\bmeta ads manager\b|\b(meta|facebook) (and|&|\/) (google|instagram)\b/i],
  ['Комьюнити-менеджмент', /\bcommunity (management|engagement|building)\b/i],
  ['Инфлюенс-маркетинг', /\binfluencers?\b|\bcreator partnerships?\b/i],
  ['Линкбилдинг', /\blink[- ]building\b|\bbacklinks?\b/i],
  ['Фактчекинг', /\bfact[- ]check(ing)?\b/i],
]

export function skillsFromEnglishText(text: string): string[] {
  return PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name)
}

export const PATTERN_SKILLS = PATTERNS.map(([name]) => name)
