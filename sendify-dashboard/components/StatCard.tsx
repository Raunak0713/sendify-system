import { type LucideIcon } from "lucide-react"

interface StatCardProps {
  label: string
  value: string | number
  max: number
  icon: LucideIcon
  gradient: string
  index?: number
}

export function StatCard({ label, value, max, icon: Icon, gradient, index = 0 }: StatCardProps) {
  const displayValue =
    label === "Usage Rate"
      ? `${Math.min(Math.round((Number(value) / Math.max(max, 1)) * 100), 100)}%`
      : Number(value).toLocaleString()

  return (
    <div
      className="relative group bg-[#1A1A1D]/80 backdrop-blur-sm rounded-2xl p-6 border border-white/5 hover:border-white/10 transition-all"
      style={{ animation: `fade-in-up 0.5s ease-out ${index * 0.1}s forwards`, opacity: 0 }}
    >
      <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${gradient} p-2.5 mb-4`}>
        <Icon className="w-5 h-5 text-black" />
      </div>
      <p className="text-sm text-[#9A9A9A] font-medium">{label}</p>
      <p className="text-2xl font-bold text-white mt-1">{displayValue}</p>
      <div className="mt-3 h-1.5 bg-white/5 rounded-full overflow-hidden">
        <div
          className={`h-full bg-gradient-to-r ${gradient} rounded-full transition-all duration-1000`}
          style={{ width: `${Math.min((Number(value) / Math.max(max, 1)) * 100, 100)}%` }}
        />
      </div>
    </div>
  )
}
