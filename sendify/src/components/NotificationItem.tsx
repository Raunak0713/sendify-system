"use client"

import { BellIcon, ExternalLink, XIcon } from "lucide-react"
import { memo } from "react"
import { motion } from "framer-motion"
import { useMessages } from "../messages"
import type { Theme } from "../styles"
import { createStyles, focusOutline, visuallyHidden } from "../styles"
import type { NotificationPayload } from "../types"

type NotificationItemProps = {
  notification: NotificationPayload
  theme: Theme
  onDelete: (id: string) => void
  dismissing?: boolean
  animateMotion?: boolean
  /** Arrived live since the panel was last closed. */
  isNew?: boolean
  /** Current time in Unix milliseconds, for the age of the notification. */
  now?: number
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
  isNew = false,
  now,
  allowedActionOrigins,
}: NotificationItemProps) {
  const styles = createStyles(theme)
  const messages = useMessages()
  const action = getNotificationAction(notification, allowedActionOrigins)
  const context = rowContext(notification.content)
  const sent = notification.timestamp ? new Date(notification.timestamp) : null

  return (
    <motion.li
      data-sendify-row={notification.notificationId}
      layout={animateMotion}
      layoutId={!animateMotion ? undefined : notification.notificationId}
      initial={!animateMotion ? false : { opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      exit={!animateMotion
        ? { opacity: 0, transition: { duration: 0 } }
        : { x: -50, opacity: 0, transition: { duration: 0.25, ease: "easeInOut" } }}
      transition={!animateMotion
        ? { duration: 0 }
        : {
          layout: { type: "spring", stiffness: 300, damping: 25 },
          duration: 0.4,
          type: "spring",
          stiffness: 300,
          damping: 25,
        }}
      style={{ ...styles.row, background: isNew ? styles.colors.arrival : styles.colors.surface }}
    >
      <span style={styles.rowIcon}>
        <BellIcon size={24} aria-hidden="true" />
        {isNew && <span aria-hidden="true" style={styles.rowDot} />}
        {isNew && <span style={visuallyHidden}>{messages.newArrival}</span>}
      </span>
      <p style={{ ...styles.rowText, gridColumn: sent ? undefined : "2 / 4" }}>{notification.content}</p>
      {sent && (
        <time
          dir="auto"
          dateTime={notification.timestamp}
          style={{ ...styles.rowTime, color: isNew ? styles.colors.text : styles.colors.soft }}
        >
          {messages.sentAt({ date: sent, now: new Date(now ?? Date.now()) })}
        </time>
      )}
      <button
        type="button"
        aria-label={messages.dismiss({ content: context })}
        aria-busy={dismissing}
        data-sendify-dismiss={notification.notificationId}
        style={{ ...styles.iconButton, opacity: dismissing ? 0.6 : 1 }}
        onClick={() => onDelete(notification.notificationId)}
        {...focusOutline(theme)}
      >
        <XIcon size={17} aria-hidden="true" />
      </button>
      {action && action.href !== null && (
        <a
          href={action.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={messages.openAction({ label: action.label, content: context })}
          style={{ ...styles.primaryButton, ...styles.rowAction, textDecoration: "none" }}
          {...focusOutline(theme)}
        >
          {action.label}
          <ExternalLink
            size={14}
            aria-hidden="true"
            style={{ display: "inline-block", marginInlineStart: "5px", verticalAlign: "-2px" }}
          />
        </a>
      )}
      {action && action.href === null && (
        <span style={{ ...styles.rowText, ...styles.rowAction, paddingTop: 0 }}>{action.label}</span>
      )}
    </motion.li>
  )
})
