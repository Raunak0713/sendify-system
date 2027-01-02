import * as React from "react"

import { cn } from "../../lib/utils"

export const tones = {
  white: "bg-white",
  cream: "bg-cream",
  mint: "bg-mint",
  sky: "bg-sky",
  lavender: "bg-lavender",
  peach: "bg-peach",
} as const

export type Tone = keyof typeof tones

const projectTones = ["mint", "sky", "lavender", "peach"] as const

/** Gives each project in a list its own color, in the order of the designs. */
export function projectTone(index: number): Tone {
  return projectTones[index % projectTones.length]!
}

export function Card({ as: Comp = "div", tone = "white", raised = false, className, ...props }: React.ComponentProps<"div"> & {
  as?: "div" | "section" | "li"
  tone?: Tone
  /** Adds the hard shadow. */
  raised?: boolean
}) {
  // The three elements share the same props here; a list item or section only changes the meaning.
  const Element = Comp as "div"
  return (
    <Element
      data-slot="card"
      className={cn("min-w-0 rounded-box border-2", tones[tone], raised && "shadow-hard", className)}
      {...props}
    />
  )
}

export function CardTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 data-slot="card-title" className={cn("display text-[1.75rem] sm:text-3xl", className)} {...props} />
}
