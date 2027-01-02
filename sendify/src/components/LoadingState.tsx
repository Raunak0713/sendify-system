"use client"

import { motion } from "framer-motion"
import { usePrefersReducedMotion } from "../hooks/useMediaPreference"
import { useMessages } from "../messages"
import type { Theme } from "../styles"
import { createStyles, tokens } from "../styles"

type LoadingStateProps = {
  theme: Theme
}

const skeletonWidths = ["75%", "90%", "60%"]

export function LoadingState({ theme }: LoadingStateProps) {
  const styles = createStyles(theme)
  const messages = useMessages()
  const prefersReducedMotion = usePrefersReducedMotion()

  return (
    <div aria-hidden="true" style={styles.state}>
      <motion.div
        animate={prefersReducedMotion ? undefined : { rotate: 360 }}
        transition={prefersReducedMotion
          ? undefined
          : { repeat: Number.POSITIVE_INFINITY, duration: 1.2, ease: "linear" }}
        style={styles.spinner}
      />

      <p style={styles.stateTitle}>{messages.loading}</p>

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: tokens.spacing.sm,
          width: "100%",
          maxWidth: "280px",
          marginTop: tokens.spacing.sm,
        }}
      >
        {skeletonWidths.map((width, i) => (
          <motion.div
            key={width}
            animate={prefersReducedMotion ? undefined : { opacity: [0.5, 1, 0.5] }}
            transition={prefersReducedMotion
              ? undefined
              : { repeat: Number.POSITIVE_INFINITY, duration: 1.5, delay: i * 0.2, ease: "easeInOut" }}
            style={{
              height: "12px",
              width,
              borderRadius: tokens.radius.control,
              background: styles.colors.skeleton,
            }}
          />
        ))}
      </div>
    </div>
  )
}
