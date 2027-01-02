import Link from "next/link"
import { Logo } from "../../components/Logo"
import styles from "./layout.module.css"

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-sky">
      <header className="border-b-2 bg-cream px-5 py-4 sm:px-10">
        <Link href="/" className="inline-flex min-h-11 items-center rounded-control">
          <Logo />
        </Link>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-8 sm:py-12">
        <div className={styles.authForm}>{children}</div>
      </main>
    </div>
  )
}
