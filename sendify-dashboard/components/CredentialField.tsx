"use client"

import { useId, useState } from "react"
import { Eye, EyeOff, Copy } from "lucide-react"
import { useCopyToClipboard } from "../hooks/use-copy-to-clipboard"

interface CredentialFieldProps {
  icon: React.ReactNode
  label: string
  value: string
  description: string
}

export function CredentialField({ icon, label, value, description }: CredentialFieldProps) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const { copy, status } = useCopyToClipboard()

  const controlClass = "p-1.5 rounded-lg hover:bg-white/5 text-[#9A9A9A] hover:text-white transition-all disabled:opacity-50"

  return (
    <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
      <div className="flex min-w-[110px] items-center gap-2">
        <div aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#FF4D00]/10 to-[#FFC700]/10">
          {icon}
        </div>
        <div>
          <p className="text-sm font-medium text-white/70">{label}</p>
          <p className="text-sm text-[#9A9A9A]">{description}</p>
        </div>
      </div>
      <div className="w-full min-w-0 flex-1">
        <div className="flex items-center justify-between rounded-xl border border-white/5 bg-[#0F0F11] px-4 py-2.5 font-mono text-sm text-white/80">
          <code id={id} hidden={!visible} className="min-w-0 break-all">{visible && value}</code>
          {!visible && <span aria-hidden="true">{"•".repeat(Math.min(value.length, 12))}</span>}
          <div className="ml-3 flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVisible(!visible)}
              className={controlClass}
              aria-label={`${visible ? "Hide" : "Show"} ${label}`}
              aria-expanded={visible}
              aria-controls={id}
            >
              {visible ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={() => void copy(value)}
              className={controlClass}
              aria-label={`Copy ${label}`}
              disabled={status === "pending"}
            >
              <Copy size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
        <p role="status" className="text-sm text-[#9A9A9A]">
          {status === "pending" && `Copying ${label}…`}
          {status === "copied" && `${label} copied.`}
          {status === "failed" && `Could not copy ${label}. Show it if hidden, then select and copy it manually.`}
        </p>
      </div>
    </div>
  )
}
