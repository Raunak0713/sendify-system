"use client"

import { BellIcon } from "lucide-react"
import { useMessages } from "../messages"
import type { Theme } from "../styles"
import { createStyles } from "../styles"

type EmptyStateProps = {
  theme: Theme
}

export function EmptyState({ theme }: EmptyStateProps) {
  const styles = createStyles(theme)
  const messages = useMessages()

  return (
    <div style={styles.state}>
      <span style={styles.stateIcon}><BellIcon aria-hidden="true" size={28} /></span>
      <p style={styles.stateTitle}>{messages.emptyTitle}</p>
      <p style={styles.stateText}>{messages.emptyDescription}</p>
    </div>
  )
}
