import type { ReactNode } from "react"
import { Card, type Tone } from "./ui/card"

/** A page or panel that has one thing to say, such as a missing project or an interrupted setup. */
export function MessagePage({ title, description, icon, tone = "peach", action, role }: {
  title: string
  description: string
  icon: ReactNode
  tone?: Tone
  action?: ReactNode
  role?: "alert"
}) {
  return (
    <div className="flex min-h-[70svh] items-center justify-center px-5 py-12">
      <Card tone={tone} raised className="w-full max-w-xl p-7 sm:p-10">
        <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-control border-2 bg-cream [&_svg]:size-7">
          {icon}
        </span>
        <div role={role}>
          <h1 className="display mt-6 text-4xl wrap-anywhere sm:text-5xl">{title}</h1>
          <p className="mt-4 text-lg font-medium wrap-anywhere">{description}</p>
        </div>
        {action && <div className="mt-7">{action}</div>}
      </Card>
    </div>
  )
}
