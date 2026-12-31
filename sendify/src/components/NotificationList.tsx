"use client"

import type { FocusEvent } from "react"
import { AnimatePresence } from "framer-motion"
import { NotificationItem } from "./NotificationItem"
import { createStyles, tokens, type Theme } from "../styles"
import type { NotificationPayload } from "../types"

const focusInset = 5

function keepFocusedControlVisible(event: FocusEvent<HTMLDivElement>) {
  const scroller = event.currentTarget
  if (event.target === scroller) return

  const viewport = scroller.getBoundingClientRect()
  const control = event.target.getBoundingClientRect()
  if (control.top < viewport.top + focusInset) {
    scroller.scrollTop += control.top - viewport.top - focusInset
  } else if (control.bottom > viewport.bottom - focusInset) {
    scroller.scrollTop += control.bottom - viewport.bottom + focusInset
  }
}

type NotificationListProps = {
  notifications: NotificationPayload[]
  theme: Theme
  onDelete: (id: string) => void
  dismissing: string[]
  allowedActionOrigins?: ReadonlySet<string> | null
  loadOlder?: () => void
  isLoadingMore: boolean
  historyPageError: string | null
}

export function NotificationList({
  notifications,
  theme,
  onDelete,
  dismissing,
  allowedActionOrigins,
  loadOlder,
  isLoadingMore,
  historyPageError,
}: NotificationListProps) {
  const { footer, retryButton } = createStyles(theme)
  return (
    <div
      role="region"
      aria-label="Notifications list"
      tabIndex={0}
      onFocus={keepFocusedControlVisible}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacing.md,
        flex: 1,
        overflowY: "auto",
        scrollbarWidth: "thin",
        scrollbarColor: `${footer.color} transparent`,
        overscrollBehaviorY: "contain",
        scrollPaddingBlock: focusInset,
        padding: focusInset,
      }}
    >
      <ul
        role="list"
        aria-label="Notifications"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: tokens.spacing.md,
          listStyle: "none",
          margin: 0,
          padding: 0,
        }}
      >
        <AnimatePresence mode="sync">
          {notifications.map((notification) => (
            <NotificationItem
              key={notification.notificationId}
              notification={notification}
              theme={theme}
              onDelete={onDelete}
              dismissing={dismissing.includes(notification.notificationId)}
              allowedActionOrigins={allowedActionOrigins}
            />
          ))}
        </AnimatePresence>
      </ul>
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
