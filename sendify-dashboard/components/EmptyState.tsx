import { type LucideIcon } from "lucide-react"
import { type ReactNode } from "react"

interface EmptyStateProps {
  icon: LucideIcon
  title: string
  description: string
  action?: ReactNode
}

export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-24 animate-fade-in-up delay-200">
      <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10 flex items-center justify-center mb-6">
        <Icon className="w-8 h-8 text-[#FFA500]" />
      </div>
      <h2 className="text-xl font-bold text-white mb-2">{title}</h2>
      <p className="text-[#9A9A9A] text-sm mb-8 text-center max-w-sm">{description}</p>
      {action}
    </div>
  )
}
