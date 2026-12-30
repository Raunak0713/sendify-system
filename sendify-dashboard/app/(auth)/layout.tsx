import Link from "next/link"
import styles from "./layout.module.css"

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-svh flex-col items-center px-4 py-6 sm:py-10">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-gradient-to-r from-[#FF4D00]/10 to-[#FFC700]/10 rounded-full blur-[120px]" />
      </div>

      <div className="relative my-auto flex w-full min-w-0 flex-col items-center gap-6 sm:gap-8">
        <Link href="/" className="flex items-center gap-3">
          <div
            aria-hidden="true"
            className="w-10 h-10 bg-gradient-to-r from-[#FF4D00] to-[#FFC700] rounded-lg flex items-center justify-center text-black font-bold text-xl"
          >
            S
          </div>
          <span className="text-2xl font-bold gradient-text">Sendify</span>
        </Link>
        <div className={styles.authForm}>{children}</div>
      </div>
    </main>
  )
}
