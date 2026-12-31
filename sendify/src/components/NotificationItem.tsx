"use client"

import { XIcon } from "lucide-react"
import { motion } from "framer-motion"
import { usePrefersReducedMotion } from "../hooks/useMediaPreference"
import type { Theme } from "../styles"
import { createStyles, tokens } from "../styles"
import type { NotificationPayload } from "../types"

type NotificationItemProps = {
  notification: NotificationPayload
  theme: Theme
  onDelete: (id: string) => void
  dismissing?: boolean
}

// Older notifications may predate the write-side action validation.
function getNotificationAction({ buttonText, buttonUrl }: NotificationPayload) {
  if (typeof buttonText !== "string" || typeof buttonUrl !== "string") return null
  const label = buttonText.trim()
  const href = buttonUrl.trim()
  if (!label || label.length > 64 || !href || href.length > 512 ||
      !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(href) || /[\s\\]/.test(href)) {
    return null
  }
  try {
    const url = new URL(href)
    return url.hostname && !url.username && !url.password ? { href, label } : null
  } catch {
    return null
  }
}

export function NotificationItem({
  notification,
  theme,
  onDelete,
  dismissing = false,
}: NotificationItemProps) {
  const styles = createStyles(theme)
  const action = getNotificationAction(notification)
  const prefersReducedMotion = usePrefersReducedMotion()

  return (
    <motion.li
      layout={!prefersReducedMotion}
      layoutId={prefersReducedMotion ? undefined : notification.notificationId}
      initial={prefersReducedMotion ? false : { opacity: 0, y: 15, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={prefersReducedMotion ? { opacity: 0, transition: { duration: 0 } } : styles.notificationItemExit}
      transition={prefersReducedMotion
        ? { duration: 0 }
        : {
          layout: { type: "spring", stiffness: 300, damping: 25 },
          duration: 0.4,
          type: "spring",
          stiffness: 300,
          damping: 25,
        }}
      whileHover={prefersReducedMotion
        ? undefined
        : {
          scale: styles.notificationItemHover.scale,
          boxShadow: styles.notificationItemHover.boxShadow,
          borderColor: "rgba(255, 77, 0, 0.3)",
        }}
      style={{
        background: styles.notificationItem.background,
        borderRadius: styles.notificationItem.borderRadius,
        padding: tokens.spacing.lg,
        boxShadow: styles.notificationItem.boxShadow,
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacing.sm,
        border: styles.notificationItem.border,
        borderLeft: "3px solid #FF4D00",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: tokens.spacing.sm,
        }}
      >
        <p
          style={{
            color: styles.notificationText.color,
            fontSize: tokens.fontSize.body,
            flex: "1 1 auto",
            minWidth: 0,
            overflowWrap: "anywhere",
            wordBreak: "break-word",
            lineHeight: "1.4",
            margin: 0,
          }}
        >
          {notification.content}
        </p>
        <motion.button
          type="button"
          aria-label="Dismiss notification"
          aria-busy={dismissing}
          data-sendify-dismiss={notification.notificationId}
          style={{
            background: "transparent",
            border: "none",
            cursor: "pointer",
            fontSize: "16px",
            color: styles.deleteButton.color,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            minWidth: "30px",
            minHeight: "30px",
            borderRadius: tokens.radius.pill,
            opacity: dismissing ? 0.6 : 1,
          }}
          whileHover={prefersReducedMotion
            ? undefined
            : {
              background: "rgba(248, 113, 113, 0.15)",
              scale: 1.1,
            }}
          whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
          onFocus={(e) => {
            e.currentTarget.style.outline = styles.focusRing.outline
            e.currentTarget.style.outlineOffset = styles.focusRing.outlineOffset
          }}
          onBlur={(e) => {
            e.currentTarget.style.outline = ""
            e.currentTarget.style.outlineOffset = ""
          }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2 }}
          onClick={() => onDelete(notification.notificationId)}
        >
          <XIcon size={18} />
        </motion.button>
      </div>
      {action && (
        <motion.a
          href={action.href}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: "inline-block",
            padding: `${tokens.spacing.sm} ${tokens.spacing.lg}`,
            background: styles.actionButton.background,
            color: styles.actionButton.color,
            borderRadius: tokens.radius.button,
            textDecoration: "none",
            fontSize: tokens.fontSize.buttonLabel,
            fontWeight: tokens.fontWeight.buttonLabel,
            textAlign: "center",
            width: "fit-content",
            maxWidth: "100%",
            boxSizing: "border-box",
            overflowWrap: "anywhere",
            whiteSpace: "normal",
            border: "1px solid rgba(255, 77, 0, 0.4)",
          }}
          whileHover={prefersReducedMotion
            ? undefined
            : {
              scale: 1.03,
              boxShadow: "0 6px 15px rgba(255, 77, 0, 0.4)",
            }}
          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2 }}
        >
          {action.label}
        </motion.a>
      )}
    </motion.li>
  )
}
