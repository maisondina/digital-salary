/**
 * Самотест регрессии надбавок и грейдовых полос. Без сети и API — чистая
 * математика на синтетических данных с ИЗВЕСТНЫМИ ответами. Запуск:
 *   npm run test-regression
 *
 * Идея проверки: мы сами генерируем «рынок» с заранее заданными надбавками
 * за навыки (например, навык A честно стоит +20 %), подмешиваем поправки на
 * регион/формат и немного случайного шума — а потом смотрим, восстановит ли
 * регрессия эти проценты обратно. Если да — формула считает правильно.
 *
 * Ключевая проверка методологии: навык, который ПРОСТО ЧАСТО встречается у
 * высокооплачиваемых senior-вакансий (но сам по себе ничего не добавляет),
 * НЕ должен получить ложную надбавку. Разность медиан тут завысила бы цифру,
 * а грейдовая регрессия — нет. Это и тестируем.
 */

import type { RawVacancy } from '../lib/sources/types'
import { skillPremiums, __test } from '../lib/calc/regression'
import { skillPremiumsByGrade, normalizeGrade, gradeBandFromText, gradeBandOf } from '../lib/calc/gradeBands'
import { salaryPointRub } from '../lib/filters/spam'
import { rankSkills, canonicalSkill, isMeaningfulSkill, cleanVacancySkills, skillKey } from '../lib/calc/skillRanking'
import type { SkillOverride } from '../lib/calc/skillRanking'
import { summarizeSkillLevel, summarizeRequirementStrength } from '../lib/extractors/extractSkillLevel'
import { computeProfession, pickMoneyWindow } from '../lib/calc/computeProfession'

let failed = 0
function ok(name: string, cond: boolean, detail = '') {
  console.log(`  ${cond ? '✅' : '❌'} ${name}${cond ? '' : `  ${detail}`}`)
  if (!cond) failed++
}
function near(name: string, got: number, expected: number, tol: number) {
  const cond = Math.abs(got - expected) <= tol
  ok(name, cond, `получили ${got.toFixed(4)}, ждали ${expected.toFixed(4)} ± ${tol}`)
}

// ── Детерминированный генератор случайных чисел (LCG) + нормальный шум ──
// Seed фиксирован, поэтому тест воспроизводим: одинаковый результат каждый раз.
let seed = 123456789
function rand(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return seed / 0x7fffffff
}
function gauss(sd: number): number {
  // Бокс–Мюллер: два равномерных → одно нормальное.
  const u1 = Math.max(rand(), 1e-9)
  const u2 = rand()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2) * sd
}

let employerSeq = 0
function mk(opts: {
  salaryUsd: number
  skills?: string[]
  country?: string | null
  remote?: boolean
  grade?: string | null
}): RawVacancy {
  return {
    source: 'hirify',
    sourceId: String(Math.floor(rand() * 1e9)),
    profession: 'Тест',
    professionRaw: 'Тест',
    title: 'Тест',
    employer: `E${++employerSeq}`, // разные работодатели: правило «≥ 15 работодателей»
    salary: { from: null, to: null, currency: 'USD' },
    location: { city: null, country: opts.country ?? 'RU', remote: opts.remote ?? false },
    skills: opts.skills ?? [],
    text: 'x'.repeat(200),
    url: null,
    postedAt: null,
    fetchedAt: new Date(),
    salaryUsd: opts.salaryUsd,
    market: 'cis',
    grade: opts.grade ?? null,
  }
}

// ============================================================
console.log('\n=== Матричная алгебра ===')
{
  // Инверсия известной матрицы [[4,7],[2,6]] = [[0.6,-0.7],[-0.2,0.4]].
  const inv = __test.invert([
    [4, 7],
    [2, 6],
  ])!
  near('inv[0][0]', inv[0][0], 0.6, 1e-9)
  near('inv[0][1]', inv[0][1], -0.7, 1e-9)
  near('inv[1][0]', inv[1][0], -0.2, 1e-9)
  near('inv[1][1]', inv[1][1], 0.4, 1e-9)
  // Вырожденная матрица → null.
  ok('вырожденная → null', __test.invert([[1, 2], [2, 4]]) === null)
}

// ============================================================
console.log('\n=== Восстановление надбавок (один рынок) ===')
{
  // «Истинная» модель: база $2000/мес. Навык A: +20 %. Навык B: 0 % (пустышка).
  // Поправки: удалёнка +15 %, страна KZ −20 % (RU — база). Лёгкий шум.
  const A = Math.log(1.2) // +20 %
  const REMOTE = Math.log(1.15)
  const KZ = Math.log(0.8)
  const base = Math.log(2000)
  const N = 700

  const data: RawVacancy[] = []
  for (let i = 0; i < N; i++) {
    const hasA = rand() < 0.45
    const hasB = rand() < 0.45 // независим от зарплаты
    const remote = rand() < 0.5
    const kz = rand() < 0.4
    let logS = base + (hasA ? A : 0) + (remote ? REMOTE : 0) + (kz ? KZ : 0) + gauss(0.05)
    const skills: string[] = []
    if (hasA) skills.push('SQL')
    if (hasB) skills.push('Excel')
    data.push(mk({ salaryUsd: Math.exp(logS), skills, country: kz ? 'KZ' : 'RU', remote }))
  }

  const res = skillPremiums(data)
  ok('регрессия сошлась', res.ok, res.reason ?? '')
  const a = res.premiums.find((p) => p.skill === 'SQL')!
  const b = res.premiums.find((p) => p.skill === 'Excel')!
  near('навык A надбавка ≈ +20 %', a.pct, 0.2, 0.05)
  ok('навык A значим', a.significant, `t=${a.tStat.toFixed(2)}`)
  near('навык B надбавка ≈ 0 %', b.pct, 0.0, 0.05)
  ok('навык B НЕ значим (пустышка)', !b.significant, `t=${b.tStat.toFixed(2)}, pct=${b.pct.toFixed(3)}`)
}

// ============================================================
console.log('\n=== Защита от ложной надбавки (грейдовый конфаундинг) ===')
{
  // Навык X сам по себе НИЧЕГО не добавляет (0 %), но встречается в основном
  // у senior-вакансий, которые платят вдвое больше junior. Наивная разность
  // медиан решила бы «X стоит дорого». Грейдовая регрессия внутри полосы
  // должна вернуть ≈ 0 — потому что внутри senior все senior, и X ни на что
  // не влияет.
  const jBase = Math.log(1500)
  const sBase = Math.log(3500) // senior платят больше
  const data: RawVacancy[] = []
  // junior: X редко (10 %)
  for (let i = 0; i < 250; i++) {
    const hasX = rand() < 0.1
    data.push(
      mk({
        salaryUsd: Math.exp(jBase + gauss(0.05)),
        skills: hasX ? ['Docker'] : [],
        grade: 'junior',
        remote: rand() < 0.5,
      }),
    )
  }
  // senior: X часто (80 %), но на зарплату не влияет
  for (let i = 0; i < 250; i++) {
    const hasX = rand() < 0.8
    data.push(
      mk({
        salaryUsd: Math.exp(sBase + gauss(0.05)),
        skills: hasX ? ['Docker'] : [],
        grade: 'senior',
        remote: rand() < 0.5,
      }),
    )
  }

  // Наивная разность медиан (для контраста) — должна быть огромной.
  const withX = data.filter((d) => d.skills.includes('Docker')).map((d) => d.salaryUsd as number)
  const woX = data.filter((d) => !d.skills.includes('Docker')).map((d) => d.salaryUsd as number)
  const med = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b)
    return s[Math.floor(s.length / 2)]
  }
  const naivePct = med(withX) / med(woX) - 1
  ok('наивная разность медиан сильно завышает (>50 %)', naivePct > 0.5, `naive=${(naivePct * 100).toFixed(0)}%`)

  // Грейдовая регрессия: внутри senior-полосы X должен быть ≈ 0 и не значим.
  const byGrade = skillPremiumsByGrade(data)
  const seniorDocker = byGrade.bands.senior.premiums.find((p) => p.skill === 'Docker')
  // В senior-полосе X есть у ~200 вакансий (≥30), значимым он быть НЕ должен.
  ok('в senior-полосе X не выделен как значимая надбавка', !seniorDocker, seniorDocker ? `pct=${seniorDocker.pct.toFixed(3)}` : '')
  ok('junior-полоса насчитана', byGrade.bands.junior.n === 250, `n=${byGrade.bands.junior.n}`)
  ok('senior-полоса насчитана', byGrade.bands.senior.n === 250, `n=${byGrade.bands.senior.n}`)
  ok('middle-полоса пуста (грейда не было)', byGrade.bands.middle.n === 0)
  ok('вакансий без грейда нет', byGrade.ungraded === 0, `ungraded=${byGrade.ungraded}`)
}

// ============================================================
console.log('\n=== Порог 5 в грейдовой полосе ===')
{
  // Навык в полосе встречается у 4 вакансий (< 5) → полоса его не показывает,
  // даже если эффект реальный.
  const data: RawVacancy[] = []
  for (let i = 0; i < 120; i++) {
    const hasRare = i < 4 // ровно 4 вакансии с навыком (< порога 5)
    data.push(
      mk({
        salaryUsd: Math.exp(Math.log(2000) + (hasRare ? Math.log(1.5) : 0) + gauss(0.03)),
        skills: hasRare ? ['Rust'] : ['Python'],
        grade: 'middle',
        remote: rand() < 0.5,
        country: rand() < 0.5 ? 'RU' : 'KZ',
      }),
    )
  }
  const byGrade = skillPremiumsByGrade(data)
  const rare = byGrade.bands.middle.premiums.find((p) => p.skill === 'Rust')
  ok('редкий навык (<5 в полосе) не показан', !rare)
}

// ============================================================
console.log('\n=== Нормализация грейдов ===')
{
  ok("'Senior'→senior", normalizeGrade('Senior') === 'senior')
  ok("'Team Lead'→senior", normalizeGrade('Team Lead') === 'senior')
  ok("'старший'→senior", normalizeGrade('старший редактор') === 'senior')
  ok("'Junior'→junior", normalizeGrade('Junior') === 'junior')
  ok("'стажёр'→junior", normalizeGrade('стажёр') === 'junior')
  ok("'Middle'→middle", normalizeGrade('Middle') === 'middle')
  ok('null→null', normalizeGrade(null) === null)
  ok("'непонятно'→null", normalizeGrade('эксперт широкого профиля') === null)
}

// ============================================================
console.log('\n=== Грейд из названия вакансии (когда метки нет) ===')
{
  ok("'Senior Copywriter'→senior", gradeBandFromText('Senior Copywriter') === 'senior')
  ok("'Старший редактор'→senior", gradeBandFromText('Старший редактор') === 'senior')
  ok("'Ведущий копирайтер'→senior", gradeBandFromText('Ведущий копирайтер') === 'senior')
  ok("'Lead Copywriter'→senior", gradeBandFromText('Lead Copywriter') === 'senior')
  ok("ловушка 'Lead Generation Specialist'→null", gradeBandFromText('Lead Generation Specialist') === null)
  ok("ловушка 'Копирайтер для lead magnet'→null", gradeBandFromText('Копирайтер для lead magnet') === null)
  ok("'Junior автор'→junior", gradeBandFromText('Junior автор') === 'junior')
  ok("'Стажёр-редактор'→junior", gradeBandFromText('Стажёр-редактор') === 'junior')
  ok("'Middle SMM-менеджер'→middle", gradeBandFromText('Middle SMM-менеджер') === 'middle')
  ok("обычный 'Копирайтер'→null", gradeBandFromText('Копирайтер') === null)
  ok("мягкая фраза в тексте уровень НЕ задаёт", gradeBandFromText('Копирайтер (важно базовое понимание SQL)') === null)
  // gradeBandOf: метка источника побеждает; иначе берём из названия.
  ok('метка grade побеждает название', gradeBandOf(mk({ salaryUsd: 2000, grade: 'senior' })) === 'senior')
  ok('без метки — берём из названия', gradeBandOf({ ...mk({ salaryUsd: 2000 }), title: 'Junior Copywriter' }) === 'junior')
}

// ============================================================
console.log('\n=== Отбор и сортировка навыков (топ для лендинга) ===')
{
  ok("синоним 'social media marketing'→'SMM'", canonicalSkill('social media marketing') === 'SMM')
  ok("синоним 'поисковая оптимизация'→'SEO'", canonicalSkill('поисковая оптимизация') === 'SEO')
  ok("новый навык не теряется (с заглавной)", canonicalSkill('python') === 'Python')
  ok("'russian' — не навык", isMeaningfulSkill('russian', 'Копирайтер') === false)
  ok("'freelance' — не навык", isMeaningfulSkill('freelance', 'Копирайтер') === false)
  ok("'copywriting' — это сама профессия копирайтера", isMeaningfulSkill('copywriting', 'Копирайтер') === false)
  ok("'английский' — навык (иностранный язык)", isMeaningfulSkill('английский', 'Копирайтер') === true)
  ok("'SEO' — навык для копирайтера", isMeaningfulSkill('seo', 'Копирайтер') === true)
  ok("'crypto' — отрасль, не навык", isMeaningfulSkill('crypto', 'Копирайтер') === false)
  ok("'content management'→'Контент-менеджмент'", canonicalSkill('content management') === 'Контент-менеджмент')

  // Рейтинг: мусор отсеян, синонимы склеены, сортировка по частоте, топ-N.
  const vac = (skills: string[]): RawVacancy => mk({ salaryUsd: 1000, skills })
  const sample = [
    vac(['copywriting', 'seo', 'russian', 'email marketing']),
    vac(['copywriting', 'seo', 'social media']), // social media → SMM (самоназвание? нет, SMM не самоназвание копирайтера)
    vac(['SEO', 'смм', 'freelance']), // SEO+seo склеятся; смм→SMM
    vac(['поисковая оптимизация', 'tilda']), // → SEO + Tilda
  ]
  const ranked = rankSkills(sample, 'Копирайтер', 9)
  const names = ranked.map((r) => r.name)
  ok('copywriting исключён (самоназвание)', !names.includes('Copywriting') && !names.includes('copywriting'))
  ok('russian исключён', !names.includes('Russian'))
  ok('freelance исключён', !names.includes('Freelance'))
  const seo = ranked.find((r) => r.name === 'SEO')
  ok('SEO склеен из 4 вариантов → count 4', seo?.count === 4, `count=${seo?.count}`)
  const smm = ranked.find((r) => r.name === 'SMM')
  ok('SMM склеен (social media + смм) → count 2', smm?.count === 2, `count=${smm?.count}`)
  ok('SEO на первом месте (самый частый)', names[0] === 'SEO', names.join(', '))

  // cleanVacancySkills: чистит навыки в самих вакансиях для дальнейших расчётов.
  const cleaned = cleanVacancySkills([vac(['copywriting', 'seo', 'russian'])], 'Копирайтер')
  ok('cleanVacancySkills убрал мусор и самоназвание', JSON.stringify(cleaned[0].skills) === JSON.stringify(['SEO']))

  // override (вердикт ИИ) перекрывает словарь-сид.
  const ov: SkillOverride = new Map([
    [skillKey('продакт-менеджмент'), { kind: 'noise', display: null }], // ИИ счёл шумом
    [skillKey('контент для reels'), { kind: 'skill', display: 'Reels-контент' }], // новый навык
    [skillKey('недвижимость'), { kind: 'industry', display: null }], // отрасль
  ])
  ok('override: шум исключён', isMeaningfulSkill('продакт-менеджмент', 'Копирайтер', ov) === false)
  ok('override: отрасль исключена', isMeaningfulSkill('недвижимость', 'Копирайтер', ov) === false)
  ok('override: новый навык → каноническое имя от ИИ', canonicalSkill('контент для reels', ov) === 'Reels-контент')
  ok('override: новый навык засчитан как навык', isMeaningfulSkill('контент для reels', 'Копирайтер', ov) === true)
}

// ============================================================
console.log('\n=== Агрегация требуемого уровня навыка ===')
{
  const s1 = summarizeSkillLevel('SEO', ['confident', 'confident', 'basic', null, null])
  ok('stated = 3 (null не считаются)', s1.stated === 3, `stated=${s1.stated}`)
  ok('типичный уровень = confident', s1.typical === 'confident', `typical=${s1.typical}`)
  ok('доля типичного = 2/3', Math.abs(s1.typicalShare - 2 / 3) < 1e-9)

  const s2 = summarizeSkillLevel('Figma', ['confident', null])
  ok('мало указаний (<3) → типичный null', s2.typical === null)

  const s3 = summarizeSkillLevel('AI', ['basic', 'confident', 'expert'])
  ok('при равенстве берём более высокий уровень', s3.typical === 'expert', `typical=${s3.typical}`)

  // Сила требования.
  const r1 = summarizeRequirementStrength('SEO', ['required', 'required', 'nice_to_have', null])
  ok('сила: stated = 3', r1.stated === 3)
  ok('сила: преобладает обязательное', r1.typical === 'required', `typical=${r1.typical}`)
  const r2 = summarizeRequirementStrength('Figma', ['nice_to_have', null])
  ok('сила: мало сигналов (<3) → null', r2.typical === null)
}

// ============================================================
console.log('\n=== Адаптивное денежное окно (computeProfession) ===')
{
  const NOW = Date.now()
  const aged = (days: number, salaryUsd: number | null, skills: string[] = []): RawVacancy => ({
    ...mk({ salaryUsd: salaryUsd ?? 1000, skills }),
    postedAt: new Date(NOW - days * 86_400_000),
    salaryUsd,
    market: 'cis',
  })

  // pickMoneyWindow: 3 свежих (<30) + 4 в районе 50 дней. Порог 5.
  // В 30 дней — 3 (<5) → расширяемся; в 60 — 7 (≥5) → окно 60.
  const salaried = [
    aged(5, 1000), aged(6, 1100), aged(7, 1200),
    aged(45, 900), aged(48, 950), aged(50, 1300), aged(52, 1000),
  ]
  const picked = pickMoneyWindow(salaried, NOW)
  ok('окно расширилось до 60 (в 30 дней мало)', picked.windowDays === 60, `window=${picked.windowDays}`)
  ok('в окне 60 — 7 вакансий', picked.vacancies.length === 7, `n=${picked.vacancies.length}`)

  // Если свежих хватает — окно остаётся узким (30).
  const fresh = Array.from({ length: 6 }, (_, i) => aged(3 + i, 1000 + i * 10))
  ok('окно осталось 30 (свежих хватает)', pickMoneyWindow(fresh, NOW).windowDays === 30)

  // computeProfession целиком: деньги по окну + популярность навыков.
  const vac: RawVacancy[] = [
    aged(5, 1000, ['seo', 'email marketing']),
    aged(6, 1200, ['seo']),
    aged(8, 800, ['seo', 'tilda']),
    aged(10, 1100, ['seo']),
    aged(12, 900, ['email marketing']),
    aged(15, null, ['seo', 'смм']), // без зарплаты — в деньги не идёт, в навыки идёт
    aged(200, 5000, ['seo']), // старше 180 — вообще не учитывается
  ]
  const res = computeProfession(vac, 'Копирайтер', { now: NOW })
  ok('спрос: 6 вакансий (старше 180 отброшена)', res.demandSampleSize === 6, `n=${res.demandSampleSize}`)
  ok('деньги: окно 30', res.money?.windowDays === 30, `w=${res.money?.windowDays}`)
  ok('деньги: 5 вакансий с зарплатой в окне', res.money?.sampleSize === 5, `n=${res.money?.sampleSize}`)
  const seo = res.skills.find((s) => s.name === 'SEO')
  ok('SEO — самый популярный навык', res.skills[0]?.name === 'SEO', res.skills.map((s) => s.name).join(', '))
  // SEO в 5 из 6 вакансий спроса (у aged-12 только email). Среди этих 5 —
  // вакансия без зарплаты (aged-15): значит, навыки учитывают и её.
  ok('SEO популярность учла и вакансию без зарплаты (5)', seo?.count === 5, `count=${seo?.count}`)
}

// ============================================================
console.log('\n=== Середина вилки (формула 0.35 убрана) ===')
{
  const point = (from: number | null, to: number | null) =>
    salaryPointRub({ salary: { from, to, currency: 'RUB' } } as unknown as RawVacancy)
  near('вилка 100k–200k → середина 150k', point(100_000, 200_000)!, 150_000, 0)
  near('только from 100k → 100k', point(100_000, null)!, 100_000, 0)
  near('только to 200k → 200k (без ×0.7)', point(null, 200_000)!, 200_000, 0)
  ok('без вилки → null', point(null, null) === null)
}

// ============================================================
console.log('')
if (failed > 0) {
  console.error(`❌ Провалено проверок: ${failed}\n`)
  process.exit(1)
}
console.log('✅ Все проверки регрессии и грейдов прошли.\n')
