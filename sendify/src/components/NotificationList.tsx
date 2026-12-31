"use client"

import { AnimatePresence } from "framer-motion"
import { NotificationItem } from "./NotificationItem"
import { createStyles, tokens, type Theme } from "../styles"
import type { NotificationPayload } from "../types"

type NotificationListProps = {
  notifications: NotificationPayload[]
  theme: Theme
  onDelete: (id: string) => void
  loadOlder?: () => void
  isLoadingMore: boolean
  historyPageError: string | null
}

export function NotificationList({
  notifications,
  theme,
  onDelete,
  loadOlder,
  isLoadingMore,
  historyPageError,
}: NotificationListProps) {
  const { retryButton } = createStyles(theme)
  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="Notifications list"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacing.md,
        flex: 1,
        overflowY: "auto",
        paddingBottom: "60px",
        scrollbarWidth: "none",
        msOverflowStyle: "none",
        padding: "5px",
      }}
    >
      <AnimatePresence mode="sync">
        {notifications.map((notification) => (
          <NotificationItem
            key={notification.notificationId}
            notification={notification}
            theme={theme}
            onDelete={onDelete}
          />
        ))}
      </AnimatePresence>
      {historyPageError && <p role="alert">{historyPageError}</p>}
      {loadOlder && (
        <button
          type="button"
          disabled={isLoadingMore}
          onClick={loadOlder}
          style={{
            padding: tokens.spacing.sm,
            background: retryButton.background,
            color: retryButton.color,
            borderRadius: tokens.radius.button,
            border: "1px solid rgba(255, 77, 0, 0.4)",
          }}
        >
          {isLoadingMore ? "Loading older notifications…" : "Load older notifications"}
        </button>
      )}
    </div>
  )
}
