"use client"

import { BellIcon } from "lucide-react"
import { motion } from "framer-motion"
import { usePrefersReducedMotion } from "../hooks/useMediaPreference"
import { useMessages } from "../messages"
import type { Theme } from "../styles"
import { createStyles, tokens } from "../styles"

type EmptyStateProps = {
  theme: Theme
}

export function EmptyState({ theme }: EmptyStateProps) {
  const styles = createStyles(theme)
  const messages = useMessages()
  const prefersReducedMotion = usePrefersReducedMotion()

  return (
    <div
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
      {/* Glow behind bell */}
      <div style={{ position: "relative", marginBottom: tokens.spacing.lg }}>
        <motion.div
          style={{
            position: "absolute",
            inset: "-15px",
            borderRadius: tokens.radius.pill,
            background:
              theme === "dark"
                ? "radial-gradient(circle, rgba(255,77,0,0.15), transparent 70%)"
                : "radial-gradient(circle, rgba(255,77,0,0.1), transparent 70%)",
            pointerEvents: "none",
            opacity: prefersReducedMotion ? 0.85 : undefined,
          }}
          animate={prefersReducedMotion ? undefined : { opacity: [0.6, 1, 0.6] }}
          transition={prefersReducedMotion
            ? undefined
            : {
              repeat: Number.POSITIVE_INFINITY,
              duration: 3,
              ease: "easeInOut",
            }}
        />
        <motion.div
          style={{
            position: "relative",
            width: "70px",
            height: "70px",
            borderRadius: "12px",
            background: styles.emptyIconContainer.background,
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            boxShadow: styles.emptyIconContainer.boxShadow,
            border: styles.emptyIconContainer.border,
          }}
          animate={prefersReducedMotion
            ? undefined
            : {
              y: [0, -6, 0],
              rotate: [0, 2, 0, -2, 0],
            }}
          transition={prefersReducedMotion
            ? undefined
            : {
              repeat: Number.POSITIVE_INFINITY,
              duration: 4,
              ease: "easeInOut",
            }}
        >
          <BellIcon aria-hidden="true" color="#FF4D00" size={35} />
        </motion.div>
      </div>

      <p style={{ ...styles.emptyTitle, margin: 0 }}>
        {messages.emptyTitle}
      </p>
      <p style={{ ...styles.emptySubtitle, margin: 0 }}>
        {messages.emptyDescription}
      </p>
    </div>
  )
}
