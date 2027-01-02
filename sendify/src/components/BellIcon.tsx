"use client"

import { useState, useEffect, type Ref } from "react"
import { BellIcon as Bell } from "lucide-react"
import { motion } from "framer-motion"
import { useMessages } from "../messages"
import type { Theme } from "../styles"
import { createStyles, focusOutline } from "../styles"

type BellIconProps = {
  count: number
  theme: Theme
  expanded: boolean
  panelId: string
  buttonRef?: Ref<HTMLButtonElement>
  onClick: () => void
}

export function BellIcon({ count, theme, expanded, panelId, buttonRef, onClick }: BellIconProps) {
  const styles = createStyles(theme)
  const messages = useMessages()
  const [prevCount, setPrevCount] = useState(count)

  useEffect(() => {
    setPrevCount(count)
  }, [count])

  const justIncreased = count > prevCount

  return (
    <motion.button
      ref={buttonRef}
      type="button"
      aria-label={messages.bell(count)}
      aria-expanded={expanded}
      aria-controls={panelId}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.repeat) event.preventDefault()
      }}
      style={styles.bell}
      whileHover={{ scale: 1.05 }}
      whileTap={{ scale: 0.95 }}
      transition={{ type: "spring", stiffness: 400, damping: 17 }}
      onClick={onClick}
      {...focusOutline(theme)}
    >
      <Bell aria-hidden="true" size={25} />

      {count > 0 && (
        <motion.span
          key="badge"
          aria-hidden="true"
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
          style={styles.badge}
        >
          {messages.badge(count)}
        </motion.span>
      )}
    </motion.button>
  )
}
