import './globals.css'
import { Golos_Text } from 'next/font/google'

const golos = Golos_Text({ subsets: ['cyrillic', 'latin'], weight: ['400', '500', '700'], display: 'swap', adjustFontFallback: false })

export const metadata = {
  title: 'Digital Salary: сколько платят диджитал-специалистам',
  description: 'Зарплаты копирайтеров, редакторов, SMM, SEO и других диджитал-специалистов в России и США по настоящим вакансиям.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body className={golos.className}>{children}</body>
    </html>
  )
}
