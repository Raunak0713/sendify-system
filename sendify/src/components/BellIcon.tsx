"use client"

import { useState, useEffect } from "react"
import { BellIcon as Bell } from "lucide-react"
import { motion } from "framer-motion"
import type { Theme } from "../styles"
import { createStyles, tokens } from "../styles"

type BellIconProps = {
  count: number
  theme: Theme
  onClick: () => void
}

export function BellIcon({ count, theme, onClick }: BellIconProps) {
  const styles = createStyles(theme)
  const [prevCount, setPrevCount] = useState(count)

  useEffect(() => {
    setPrevCount(count)
  }, [count])

  const justIncreased = count > prevCount

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault()
      onClick()
    }
  }

  return (
    <motion.div
      role="button"
      tabIndex={0}
      aria-label={
        count > 0
          ? `Notifications (${count > 9 ? "9+" : count} unread)`
          : "Notifications"
      }
      aria-expanded={false}
      onKeyDown={handleKeyDown}
      style={{
        position: "relative",
        fontSize: "2rem",
        cursor: "pointer",
        color: styles.bellIcon.color,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        width: "50px",
        height: "50px",
        borderRadius: "12px",
        background: styles.bellIcon.background,
        boxShadow: styles.bellIcon.boxShadow,
        border: styles.bellIcon.border,
      }}
      whileHover={{
        scale: styles.bellIconHover.scale,
        boxShadow: styles.bellIconHover.boxShadow,
      }}
      whileTap={styles.bellIconTap}
      onFocus={(e) => {
        e.currentTarget.style.outline = styles.focusRing.outline
        e.currentTarget.style.outlineOffset = styles.focusRing.outlineOffset
      }}
      onBlur={(e) => {
        e.currentTarget.style.outline = ""
        e.currentTarget.style.outlineOffset = ""
      }}
      transition={{ type: "spring", stiffness: 400, damping: 17 }}
      onClick={onClick}
    >
      <Bell />

      {count > 0 && (
        <motion.div
          key="badge"
          initial={
            justIncreased ? { scale: 1.3 } : { scale: 0 }
          }
          animate={{ scale: 1 }}
          transition={{
            type: "spring",
            stiffness: 500,
            damping: 15,
            delay: justIncreased ? 0 : 0.1,
          }}
          style={{
            position: "absolute",
            top: "-5px",
            right: "-5px",
            width: "20px",
            height: "20px",
            background: styles.badge.background,
            borderRadius: tokens.radius.pill,
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            fontSize: tokens.fontSize.badge,
            fontWeight: tokens.fontWeight.badge,
            color: styles.badge.color,
            border: styles.badge.border,
            boxShadow: styles.badge.boxShadow,
          }}
        >
          {count > 9 ? "9+" : count}
        </motion.div>
      )}
    </motion.div>
  )
}
