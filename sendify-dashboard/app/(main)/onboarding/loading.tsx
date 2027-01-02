import { LoaderCircle } from "lucide-react"
import { Logo } from "../../../components/Logo"

export default function Loading() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 px-5">
      <Logo />
      <div className="flex items-center gap-4 rounded-box border-2 bg-mint px-7 py-6 shadow-hard">
        <LoaderCircle aria-hidden="true" className="size-7 shrink-0 animate-spin" />
        <p role="status" aria-label="Account setup" className="text-lg font-semibold">
          Setting up your account…
        </p>
      </div>
    </main>
  )
}
