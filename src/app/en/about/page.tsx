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
            The calculator shows what digital specialists are paid and which skills make a difference. The figures come from real job postings, not surveys.
          </p>

          <Section title="What you see">
            <p>The market range: the lower quarter, the middle and the upper quarter of pay in postings for the role. Half of all postings pay between the outer figures.</p>
            <p>
              Skills: how often employers ask for each one and whether it changes pay. We only show a premium when it passes our check. For every other skill we say so: no proven effect on pay.
            </p>
          </Section>

          <Section title="Where the data comes from">
            <p>
              Hirify, Himalayas and company career pages on Greenhouse, Lever and Ashby. New postings are collected every day. We use postings in US dollars only and annual pay, so that markets with different currencies are not mixed into one figure.
            </p>
            <p>We identify the role from the job title. When a title is ambiguous, we leave the posting out rather than mix in someone else&apos;s pay.</p>
          </Section>

          <Section title="How one posting becomes one number">
            <p>We take the midpoint of the posted range, or the single figure if only one is given. If the posting doesn&apos;t say whether pay is hourly, monthly or annual and the amount doesn&apos;t make it clear, we leave it out.</p>
            <p>Wide ranges stay in: large companies often post one range for several locations. Such postings simply carry less weight.</p>
          </Section>

          <Section title="How we check a skill premium">
            <p>
              We compare postings for the same role and level, with and without the skill. We test dozens of skills at once, and with that many tests a couple of them will always show a gap by chance. So the bar is strict: the gap must hold after correcting for the number of tests, and the skill must appear in postings from at least 15 employers.
            </p>
            <p>
              &ldquo;Postings that ask for this skill pay 20% more&rdquo; describes how the market values the requirement. It isn&apos;t a promised raise: pay also depends on experience, the company and negotiation.
            </p>
            <p>Premiums for different skills are multiplied, not added up in dollars: adding them inflates the total.</p>
          </Section>

          <Section title="What the calculator doesn't know">
            <p>
              A posting shows what is offered, not what is finally paid. Many postings carry no country, so &ldquo;USD&rdquo; mixes US roles with remote roles paid in dollars. Figures are based on postings that publish pay, which are more common in US states with pay transparency laws.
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
