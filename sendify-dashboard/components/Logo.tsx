import { Bell } from "lucide-react"
import { cn } from "../lib/utils"

/** The name is hidden where there is only room for the bell, so the surrounding link needs its own label there. */
export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <Bell aria-hidden="true" strokeWidth={2.5} className="size-8 shrink-0 text-orange" />
      {!compact && <span className="display text-[1.75rem]">Sendify</span>}
    </span>
  )
}
