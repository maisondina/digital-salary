import Link from 'next/link'

/** "How we calculate" — methodology in plain English. Draft for Dina's review. */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold text-gray-900 mb-3">{title}</h2>
      <div className="space-y-3 text-gray-700 leading-relaxed">{children}</div>
    </section>
  )
}

export const metadata = { title: 'How we calculate — Digital Salary' }

export default function AboutPageEn() {
  return (
    <div lang="en" className="min-h-screen bg-gray-50 p-4 md:p-8">
      <div className="max-w-3xl mx-auto">
        <nav className="flex items-center gap-6 mb-8 text-sm">
          <Link href="/en" className="text-blue-700 hover:underline">
            ← Calculator
          </Link>
          <Link href="/about" className="text-blue-700 hover:underline">
            Русский
          </Link>
        </nav>

        <article className="bg-white border rounded-2xl p-6 md:p-10">
          <h1 className="text-3xl font-semibold text-gray-900">How we calculate</h1>
          <p className="mt-3 text-lg text-gray-600">
            The calculator shows what digital specialists are paid and which skills employers ask for. The figures come from real job postings, not surveys.
          </p>

          <Section title="What you see">
            <p>
              Typical pay is the range that half of job posts fall into: a quarter pay less and a quarter pay more. On the scale it is the blue part. The light parts are pay below and above typical. The ends of the scale are the lowest and highest 10% of pay, so that a few extreme figures don&apos;t stretch it.
            </p>
            <p>The median is the amount that half of job posts pay more than and half pay less than.</p>
            <p>Enter an amount under “Compare your pay or an offer” and the calculator marks it on the scale and tells you what share of job posts pay less.</p>
            <p>Skills are the ones job posts for the role mention most, in order. For each we show how often it is asked for and the median pay in those posts, when at least 10 of them state pay.</p>
          </Section>

          <Section title="Where the data comes from">
            <p>
              Hirify, Himalayas and company career pages on Greenhouse, Lever and Ashby. New postings are collected every day, and the figures here are updated weekly from the last 12 months. Russia and the US are counted separately and never mixed. Russian postings usually state monthly pay and US ones annual pay; you can switch between the two.
            </p>
            <p>We show a role once it has at least 30 job posts with pay. We identify the role from the job title. When a title is ambiguous, we leave the posting out rather than mix in someone else&apos;s pay.</p>
          </Section>

          <Section title="How one posting becomes one number">
            <p>We take the midpoint of the posted range, or the single figure if only one is given. If the posting doesn&apos;t say whether pay is hourly, monthly or annual and the amount doesn&apos;t make it clear, we leave it out.</p>
            <p>Wide ranges stay in: large companies often post one range for several locations.</p>
          </Section>

          <Section title="Why a skill&apos;s median is not its price">
            <p>
              Posts that ask for a skill differ in other ways too: level, company, city. An honest price for a skill needs hundreds of posts for one role at one level. We don&apos;t have that many yet, so we only show what we can count exactly: what posts with the skill pay, without claiming why.
            </p>
          </Section>

          <Section title="What the calculator doesn't know">
            <p>
              A posting shows what is offered, not what is finally paid. Russian postings usually state pay after tax, US ones before tax. US figures are based on postings that publish pay, which are more common in US states with pay transparency laws. We have no data for August to October 2026.
            </p>
          </Section>

          <Section title="Open source">
            <p>
              The code and methodology are open:{' '}
              <a href="https://github.com/maisondina/digital-salary" target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline">
                github.com/maisondina/digital-salary
              </a>
              .
            </p>
          </Section>
        </article>
      </div>
    </div>
  )
}
