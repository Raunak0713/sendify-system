"use client"

import { ExternalLink, XIcon } from "lucide-react"
import { memo } from "react"
import { motion } from "framer-motion"
import { useMessages } from "../messages"
import type { Theme } from "../styles"
import { createStyles, tokens } from "../styles"
import type { NotificationPayload } from "../types"

type NotificationItemProps = {
  notification: NotificationPayload
  theme: Theme
  onDelete: (id: string) => void
  dismissing?: boolean
  animateMotion?: boolean
  /** Allowed action origins. When omitted, any HTTPS destination is accepted. */
  allowedActionOrigins?: ReadonlySet<string> | null
}

type NotificationAction = {
  label: string
  href: string | null
}

const rowContextLimit = 60

// Lists of buttons and links are read without their row, so each control names
// its notification. Long messages are cut at a whole character.
function rowContext(content: string) {
  const characters = Array.from(content.replace(/\s+/g, " ").trim())
  return characters.length > rowContextLimit
    ? `${characters.slice(0, rowContextLimit).join("").trimEnd()}…`
    : characters.join("")
}

// Older notifications may predate the write-side action validation, so the
// destination policy is applied again at render time. A rejected destination
// degrades to plain text instead of an outbound link.
function getNotificationAction(
  { buttonText, buttonUrl }: NotificationPayload,
  allowedOrigins: ReadonlySet<string> | null | undefined,
): NotificationAction | null {
  if (typeof buttonText !== "string") return null
  const label = buttonText.trim()
  if (!label || label.length > 64) return null
  if (typeof buttonUrl !== "string") return { label, href: null }
  const href = buttonUrl.trim()
  if (href.length > 512 || !/^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(href) || /[\s\\]/.test(href)) {
    return { label, href: null }
  }
  try {
    const url = new URL(href)
    const allowed = url.protocol === "https:" &&
      Boolean(url.hostname) && !url.username && !url.password &&
      (allowedOrigins == null || allowedOrigins.has(url.origin))
    return { label, href: allowed ? href : null }
  } catch {
    return { label, href: null }
  }
}

export const NotificationItem = memo(function NotificationItem({
  notification,
  theme,
  onDelete,
  dismissing = false,
  animateMotion = true,
  allowedActionOrigins,
}: NotificationItemProps) {
  const styles = createStyles(theme)
  const messages = useMessages()
  const action = getNotificationAction(notification, allowedActionOrigins)
  const context = rowContext(notification.content)

  return (
    <motion.li
      data-sendify-row={notification.notificationId}
      layout={animateMotion}
      layoutId={!animateMotion ? undefined : notification.notificationId}
      initial={!animateMotion ? false : { opacity: 0, y: 15, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={!animateMotion ? { opacity: 0, transition: { duration: 0 } } : styles.notificationItemExit}
      transition={!animateMotion
        ? { duration: 0 }
        : {
          layout: { type: "spring", stiffness: 300, damping: 25 },
          duration: 0.4,
          type: "spring",
          stiffness: 300,
          damping: 25,
        }}
      whileHover={!animateMotion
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
        borderInlineStart: "3px solid #FF4D00",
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
          aria-label={messages.dismiss({ content: context })}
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
          whileHover={!animateMotion
            ? undefined
            : {
              background: "rgba(248, 113, 113, 0.15)",
              scale: 1.1,
            }}
          whileTap={!animateMotion ? undefined : { scale: 0.9 }}
          onFocus={(e) => {
            e.currentTarget.style.outline = styles.focusRing.outline
            e.currentTarget.style.outlineOffset = styles.focusRing.outlineOffset
          }}
          onBlur={(e) => {
            e.currentTarget.style.outline = ""
            e.currentTarget.style.outlineOffset = ""
          }}
          transition={!animateMotion ? { duration: 0 } : { duration: 0.2 }}
          onClick={() => onDelete(notification.notificationId)}
        >
          <XIcon size={18} aria-hidden="true" />
        </motion.button>
      </div>
      {action && action.href !== null && (
        <motion.a
          href={action.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={messages.openAction({ label: action.label, content: context })}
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
          whileHover={!animateMotion
            ? undefined
            : {
              scale: 1.03,
              boxShadow: "0 6px 15px rgba(255, 77, 0, 0.4)",
            }}
          whileTap={!animateMotion ? undefined : { scale: 0.97 }}
          transition={!animateMotion ? { duration: 0 } : { duration: 0.2 }}
        >
          {action.label}
          <ExternalLink
            size={14}
            aria-hidden="true"
            style={{ display: "inline-block", marginInlineStart: tokens.spacing.xs, verticalAlign: "-2px" }}
          />
        </motion.a>
      )}
      {action && action.href === null && (
        <span
          style={{
            color: styles.notificationText.color,
            fontSize: tokens.fontSize.buttonLabel,
            fontWeight: tokens.fontWeight.buttonLabel,
            overflowWrap: "anywhere",
          }}
        >
          {action.label}
        </span>
      )}
    </motion.li>
  )
})
