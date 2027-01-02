import Link from "next/link"
import { cn } from "../lib/utils"
import { Card, type Tone } from "./ui/card"

interface StatCardProps {
  label: string
  /** Undefined while the figure loads. */
  value: string | number | undefined
  detail?: string
  tone: Tone
  /** Makes the label a link that covers the whole card. */
  href?: string
}

export function StatCard({ label, value, detail, tone, href }: StatCardProps) {
  const shown = typeof value === "number" ? value.toLocaleString("en-IN") : value

  return (
    <Card tone={tone} raised className={cn("relative px-6 py-5 sm:px-7", href && "focus-within:outline-3 focus-within:outline-offset-3 focus-within:outline-focus")}>
      <p className="text-lg font-semibold">
        {href
          ? <Link href={href} className="after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-none">{label}</Link>
          : label}
      </p>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {shown === undefined
          ? <span className="display text-5xl sm:text-6xl"><span aria-hidden="true">–</span><span className="sr-only">Loading</span></span>
          : <span className="display text-5xl wrap-anywhere sm:text-6xl">{shown}</span>}
        {detail && <span className="text-lg font-medium">{detail}</span>}
      </p>
    </Card>
  )
}
