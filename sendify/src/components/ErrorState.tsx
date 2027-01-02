"use client"

import { AlertCircle } from "lucide-react"
import { useMessages } from "../messages"
import type { Theme } from "../styles"
import { createStyles, focusOutline } from "../styles"

type ErrorStateProps = {
  theme: Theme
  message: string
  onRetry: () => void
}

export function ErrorState({ theme, message, onRetry }: ErrorStateProps) {
  const styles = createStyles(theme)
  const messages = useMessages()

  return (
    <div style={styles.state}>
      <span style={styles.stateIcon}><AlertCircle aria-hidden="true" size={28} /></span>
      <p style={styles.stateTitle}>{messages.errorTitle}</p>
      <p style={styles.stateText}>{message}</p>
      <button
        type="button"
        aria-label={messages.retryLabel}
        onClick={onRetry}
        style={{ ...styles.primaryButton, marginTop: "6px" }}
        {...focusOutline(theme)}
      >
        {messages.retry}
      </button>
    </div>
  )
}
