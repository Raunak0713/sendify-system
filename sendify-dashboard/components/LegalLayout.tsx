import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import Footer from "./footer"
import { Logo } from "./Logo"
import { Card } from "./ui/card"

interface LegalLayoutProps {
  title: string
  children: React.ReactNode
}

export default function LegalLayout({ title, children }: LegalLayoutProps) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b-2">
        <div className="mx-auto flex max-w-[90rem] items-center justify-between gap-4 px-5 py-4 sm:px-10">
          <Link href="/" aria-label="Sendify home" className="inline-flex min-h-11 items-center rounded-control">
            <Logo />
          </Link>
          <Link href="/" className="inline-flex min-h-11 items-center gap-2 rounded-control font-semibold hover:underline hover:underline-offset-4">
            <ArrowLeft aria-hidden="true" className="size-5" />
            Back to home
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-5 py-12 sm:px-10 sm:py-16">
        <h1 className="display border-b-4 pb-6 text-[2.5rem] wrap-anywhere sm:text-6xl">{title}</h1>
        <Card className="mt-8 space-y-4 p-6 text-lg leading-relaxed sm:p-8 [&_a]:font-semibold [&_a]:underline [&_a]:underline-offset-4 [&_a]:wrap-anywhere">
          {children}
        </Card>
      </main>

      <Footer />
    </div>
  )
}
