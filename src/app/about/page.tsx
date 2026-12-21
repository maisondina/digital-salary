import Link from 'next/link'

/** «Как мы считаем» — методология простыми словами. Черновик текста на согласование Дине. */

const nb = '\u00A0'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold text-gray-900 mb-3">{title}</h2>
      <div className="space-y-3 text-gray-700 leading-relaxed">{children}</div>
    </section>
  )
}

export const metadata = { title: 'Как мы считаем — Digital Salary' }

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-gray-50 p-4 md:p-8">
      <div className="max-w-3xl mx-auto">
        <nav className="flex items-center gap-6 mb-8 text-sm">
          <Link href="/" className="text-blue-700 hover:underline">
            ← Калькулятор
          </Link>
          <Link href="/author" className="text-blue-700 hover:underline">
            Автор
          </Link>
          <Link href="/en/about" className="text-blue-700 hover:underline">
            English
          </Link>
        </nav>

        <article className="bg-white border rounded-2xl p-6 md:p-10">
          <h1 className="text-3xl font-semibold text-gray-900">Как мы считаем</h1>
          <p className="mt-3 text-lg text-gray-600">
            Калькулятор показывает, сколько платят диджитал-специалистам и{nb}какие навыки просят работодатели. Цифры берём из{nb}настоящих вакансий, а не из{nb}опросов.
          </p>

          <Section title="Что на экране">
            <p>
              Шкала зарплат: одна точка — одна вакансия. Двигаете ползунок и{nb}видите, в{nb}какой доле вакансий платят меньше выбранной суммы. Вначале ползунок стоит на{nb}медиане.
            </p>
            <p>
              Навыки: сначала те, что чаще просят. Отметьте свои, и{nb}калькулятор посчитает вакансии, где вам знакомо всё, что перечислил работодатель. Рядом видно, какой навык добавит больше всего вакансий.
            </p>
          </Section>

          <Section title="Откуда данные">
            <p>
              Россия: Hirify, агрегатор вакансий из{nb}Telegram-каналов и{nb}сайтов компаний. США: Hirify, Himalayas и{nb}карьерные страницы компаний на{nb}Greenhouse, Lever и{nb}Ashby. Новые вакансии собираем каждый день, цифры на{nb}сайте обновляем раз в{nb}неделю. Берём вакансии за{nb}последний год.
            </p>
            <p>
              Профессию определяем по{nb}названию вакансии. Правила сверили с{nb}прежней разметкой: совпадение 94%. Если название спорное, вакансию не{nb}берём, чтобы не{nb}смешивать чужие зарплаты.
            </p>
          </Section>

          <Section title="Как получаем одну цифру из вакансии">
            <p>
              Берём середину вилки. Если указана одна граница, берём её. Рубли считаем в{nb}рублях, другие валюты переводим по{nb}курсу ЦБ{nb}РФ. В{nb}России зарплату обычно пишут за{nb}месяц, в{nb}США — за{nb}год. На{nb}экране можно переключить.
            </p>
            <p>
              Если в{nb}вакансии не{nb}сказано, за{nb}какой срок зарплата, и{nb}по{nb}сумме этого не{nb}понять, вакансию не{nb}считаем.
            </p>
          </Section>

          <Section title="Что отсеиваем">
            <p>
              Дубли одной вакансии с{nb}разных сайтов и{nb}зарплаты, которые выбиваются из{nb}рынка в{nb}десятки раз. Широкие вилки не{nb}выкидываем: у{nb}крупных компаний одна вакансия часто открыта сразу на{nb}несколько городов.
            </p>
          </Section>

          <Section title="Почему не пишем, сколько стоит навык">
            <p>
              Чтобы честно назвать цену навыка, нужны сотни вакансий одной профессии и{nb}одного уровня. Пока их меньше, и{nb}разница в{nb}зарплате может быть случайной. Поэтому показываем то, что можно посчитать точно: сколько вакансий просят навык и{nb}сколько из{nb}них вам подходят.
            </p>
          </Section>

          <Section title="Почему медиана, а не среднее">
            <div className="bg-gray-50 rounded-xl p-4">
              <p>Пять копирайтеров получают 40, 50, 55, 60 и{nb}250 тысяч рублей.</p>
              <p>Среднее — 91 тысяча: так не{nb}получает никто из{nb}пятерых.</p>
              <p>Медиана — 55 тысяч: столько получает типичный специалист.</p>
            </div>
          </Section>

          <Section title="Чего калькулятор не знает">
            <p>
              Вакансия говорит, сколько обещают, а{nb}не{nb}сколько в{nb}итоге платят. В{nb}российских вакансиях зарплату чаще пишут на{nb}руки, в{nb}американских — до{nb}налогов, поэтому рынки не{nb}сравниваем напрямую. С{nb}августа по{nb}октябрь 2026 года сбор не{nb}работал, и{nb}этих месяцев в{nb}данных нет.
            </p>
          </Section>

          <Section title="Открытый код">
            <p>
              Весь код и{nb}методология открыты:{' '}
              <a href="https://github.com/maisondina/digital-salary" target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline">
                github.com/maisondina/digital-salary
              </a>
              . Подробная методология — в{nb}файле METHODOLOGY.md, найденные и{nb}исправленные ошибки — в{nb}docs/errors.md.
            </p>
          </Section>
        </article>
      </div>
    </div>
  )
}
