"use client"

import { AnimatePresence } from "framer-motion"
import { NotificationItem } from "./NotificationItem"
import type { Theme } from "../styles"
import { tokens } from "../styles"
import type { NotificationPayload } from "../types"

type NotificationListProps = {
  notifications: NotificationPayload[]
  theme: Theme
  onDelete: (id: string) => void
}

export function NotificationList({
  notifications,
  theme,
  onDelete,
}: NotificationListProps) {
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
    </div>
  )
}
