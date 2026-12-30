"use client"

import { useRef, useState } from "react"

export function useCopyToClipboard() {
  const [status, setStatus] = useState<"idle" | "pending" | "copied" | "failed">("idle")
  const copyInProgress = useRef(false)

  async function copy(text: string) {
    if (copyInProgress.current) return
    copyInProgress.current = true
    setStatus("pending")
    try {
      await navigator.clipboard.writeText(text)
      setStatus("copied")
    } catch {
      setStatus("failed")
    } finally {
      copyInProgress.current = false
    }
  }

  return { copy, status }
}
