"use client"

import { useState } from "react"
import { cn } from "../lib/utils"
import { Copy, Check } from "lucide-react"

interface CodeBlockProps {
  code: string
  className?: string
}

export default function CodeBlock({ code, className }: CodeBlockProps) {
  const [copied, setCopied] = useState(false)

  const copy = () => {
    navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className={cn("relative group overflow-hidden rounded-xl border border-white/10", className)}>
      <pre className="overflow-x-auto bg-black/60 p-4 text-sm text-[#FFC700] font-mono leading-relaxed">
        <code>{code}</code>
      </pre>
      <button
        onClick={copy}
        className="absolute top-3 right-3 bg-[#1A1A1D] border border-white/10 text-[#9A9A9A] hover:text-white rounded-lg px-2 py-1 text-xs opacity-0 group-hover:opacity-100 transition-opacity"
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  )
}
