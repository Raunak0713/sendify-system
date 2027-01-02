"use client"

import { AlertCircle } from "lucide-react"
import { motion } from "framer-motion"
import { useMessages } from "../messages"
import type { Theme } from "../styles"
import { createStyles, tokens } from "../styles"

type ErrorStateProps = {
  theme: Theme
  message: string
  onRetry: () => void
}

export function ErrorState({ theme, message, onRetry }: ErrorStateProps) {
  const styles = createStyles(theme)
  const messages = useMessages()

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.8, rotate: -6 }}
      animate={{ opacity: 1, scale: 1, rotate: 0 }}
      transition={{
        type: "spring",
        stiffness: 200,
        damping: 15,
      }}
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        flex: 1,
        textAlign: "center",
        gap: tokens.spacing.md,
        padding: tokens.spacing.xl,
      }}
    >
      <motion.div
        animate={{ rotate: [0, -8, 8, -8, 0] }}
        transition={{ duration: 0.5, delay: 0.3 }}
      >
        <AlertCircle aria-hidden="true"
          size={40}
          color={styles.errorIcon.color}
          strokeWidth={1.5}
        />
      </motion.div>

      <p style={{ ...styles.errorTitle, margin: 0 }}>
        {messages.errorTitle}
      </p>

      <p style={{ ...styles.errorMessage, margin: 0 }}>{message}</p>

      <motion.button
        type="button"
        aria-label={messages.retryLabel}
        onClick={onRetry}
        style={{
          padding: `${tokens.spacing.sm} ${tokens.spacing.xl}`,
          background: styles.retryButton.background,
          color: styles.retryButton.color,
          borderRadius: tokens.radius.button,
          fontSize: tokens.fontSize.buttonLabel,
          fontWeight: tokens.fontWeight.buttonLabel,
          border: "1px solid rgba(255, 77, 0, 0.4)",
          cursor: "pointer",
        }}
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        onFocus={(e) => {
          e.currentTarget.style.outline = styles.focusRing.outline
          e.currentTarget.style.outlineOffset = styles.focusRing.outlineOffset
        }}
        onBlur={(e) => {
          e.currentTarget.style.outline = ""
          e.currentTarget.style.outlineOffset = ""
        }}
      >
        {messages.retry}
      </motion.button>
    </motion.div>
  )
}
