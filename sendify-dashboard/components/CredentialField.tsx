"use client"

import { useState } from "react"
import { Eye, Copy } from "lucide-react"

interface CredentialFieldProps {
  icon: React.ReactNode
  label: string
  value: string
}

export function CredentialField({ icon, label, value }: CredentialFieldProps) {
  const [visible, setVisible] = useState(false)

  const copyToClipboard = () => {
    navigator.clipboard.writeText(value)
    // Toast is handled by the parent (avoids coupling to sonner here)
  }

  return (
    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
      <div className="flex items-center gap-2 min-w-[110px]">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10 flex items-center justify-center">
          {icon}
        </div>
        <span className="text-sm font-medium text-white/70">{label}</span>
      </div>
      <div className="relative flex-1 w-full">
        <div className="bg-[#0F0F11] border border-white/5 rounded-xl px-4 py-2.5 text-sm font-mono text-white/80 flex items-center justify-between">
          <span className="truncate">{visible ? value : "•".repeat(Math.min(value.length, 30))}</span>
          <div className="flex items-center gap-1.5 shrink-0 ml-3">
            <button
              onClick={() => setVisible(!visible)}
              className="p-1.5 rounded-lg hover:bg-white/5 text-[#9A9A9A] hover:text-white transition-all"
              aria-label={visible ? "Hide credential" : "Show credential"}
            >
              <Eye size={15} />
            </button>
            <button
              onClick={copyToClipboard}
              className="p-1.5 rounded-lg hover:bg-white/5 text-[#9A9A9A] hover:text-white transition-all"
              aria-label={`Copy ${label}`}
            >
              <Copy size={15} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
