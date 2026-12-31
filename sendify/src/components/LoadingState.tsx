"use client"

import { motion } from "framer-motion"
import type { Theme } from "../styles"
import { createStyles, tokens } from "../styles"

type LoadingStateProps = {
  theme: Theme
}

export const loadingNotificationsMessage = "Loading notifications…"

const skeletonWidths = ["75%", "90%", "60%"]

export function LoadingState({ theme }: LoadingStateProps) {
  const styles = createStyles(theme)

  return (
    <div
      aria-hidden="true"
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        flex: 1,
        textAlign: "center",
        gap: tokens.spacing.lg,
        padding: tokens.spacing.xl,
      }}
    >
      {/* Spinner */}
      <motion.div
        animate={{ rotate: 360 }}
        transition={{
          repeat: Number.POSITIVE_INFINITY,
          duration: 1.2,
          ease: "linear",
        }}
        style={{
          width: "36px",
          height: "36px",
          borderRadius: tokens.radius.pill,
          border: styles.spinner.border,
          borderTopColor: styles.spinner.borderTopColor,
          marginBottom: tokens.spacing.sm,
        }}
      />

      <p style={{ ...styles.emptyTitle, margin: 0 }}>{loadingNotificationsMessage}</p>

      {/* Skeleton bars */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: tokens.spacing.sm,
          width: "100%",
          maxWidth: "280px",
        }}
      >
        {skeletonWidths.map((width, i) => (
          <motion.div
            key={i}
            animate={{ opacity: [0.25, 0.55, 0.25] }}
            transition={{
              repeat: Number.POSITIVE_INFINITY,
              duration: 1.5,
              delay: i * 0.2,
              ease: "easeInOut",
            }}
            style={{
              height: "12px",
              width,
              borderRadius: tokens.radius.button,
              background:
                theme === "dark"
                  ? "rgba(255, 255, 255, 0.05)"
                  : "rgba(255, 77, 0, 0.12)",
            }}
          />
        ))}
      </div>
    </div>
  )
}
