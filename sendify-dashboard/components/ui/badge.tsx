import * as React from "react"

import { cn } from "../../lib/utils"
import { tones, type Tone } from "./card"

/** A flat status label. Use `outlined` beside a heading, and `dot` for a live state. */
export function Badge({ tone = "mint", outlined = false, dot, className, children, ...props }: React.ComponentProps<"span"> & {
  tone?: Tone
  outlined?: boolean
  dot?: "success" | "danger" | "waiting"
}) {
  return (
    <span
      data-slot="badge"
      className={cn(
        "inline-flex w-fit max-w-full items-center gap-2 rounded-lg px-3 py-1 text-[0.9375rem] font-semibold",
        tones[tone],
        outlined && "border-2",
        dot && "rounded-full",
        className,
      )}
      {...props}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cn(
            "size-2.5 shrink-0 rounded-full",
            dot === "success" ? "bg-success" : dot === "danger" ? "bg-danger" : "animate-pulse bg-soft",
          )}
        />
      )}
      {children}
    </span>
  )
}
