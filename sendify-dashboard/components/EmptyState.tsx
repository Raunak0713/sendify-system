import { type LucideIcon } from "lucide-react"
import { type ReactNode } from "react"

interface EmptyStateProps {
  icon: LucideIcon
  title: string
  description: string
  action?: ReactNode
}

/** Goes inside a card, which supplies the outline and color. */
export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span aria-hidden="true" className="mb-5 flex size-14 items-center justify-center rounded-control border-2 bg-peach">
        <Icon className="size-7" />
      </span>
      <h2 className="display text-3xl">{title}</h2>
      <p className="mt-3 max-w-md text-lg">{description}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}
