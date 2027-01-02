"use client"

import { Component, createRef, type FocusEvent, type HTMLAttributes } from "react"
import { AnimatePresence } from "framer-motion"
import { NotificationItem } from "./NotificationItem"
import { useMessages, type NotificationFeedErrorCode } from "../messages"
import { createStyles, tokens, type Theme } from "../styles"
import type { NotificationPayload } from "../types"

const focusInset = 5
const animatedRowLimit = 25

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

type ScrollAnchor = { id: string; offset: number }
type RegionProps = HTMLAttributes<HTMLDivElement> & { notifications: NotificationPayload[] }

class ScrollAnchoredRegion extends Component<RegionProps, object, ScrollAnchor | null> {
  private region = createRef<HTMLDivElement>()

  getSnapshotBeforeUpdate(previous: RegionProps): ScrollAnchor | null {
    const scroller = this.region.current
    if (!scroller || scroller.scrollTop <= 0 || previous.notifications === this.props.notifications) return null

    const retainedIds = new Set(this.props.notifications.map(({ notificationId }) => notificationId))
    for (const row of Array.from(scroller.querySelectorAll<HTMLElement>("[data-sendify-row]"))) {
      const id = row.dataset.sendifyRow
      if (id && retainedIds.has(id) && row.offsetTop + row.offsetHeight > scroller.scrollTop &&
          row.offsetTop < scroller.scrollTop + scroller.clientHeight) {
        return { id, offset: row.offsetTop - scroller.scrollTop }
      }
    }
    return null
  }

  componentDidUpdate(_previous: RegionProps, _state: object, anchor: ScrollAnchor | null) {
    const scroller = this.region.current
    if (!scroller || !anchor) return

    const rows = scroller.querySelectorAll<HTMLElement>("[data-sendify-row]")
    const row = Array.from(rows).find((element) => element.dataset.sendifyRow === anchor.id)
    // Layout offsets stay stable while Framer Motion animates transforms.
    if (row) scroller.scrollTop = row.offsetTop - anchor.offset
  }

  render() {
    const { notifications: _notifications, ...regionProps } = this.props
    return <div ref={this.region} {...regionProps} />
  }
}

type NotificationListProps = {
  notifications: NotificationPayload[]
  theme: Theme
  onDelete: (id: string) => void
  dismissing: string[]
  allowedActionOrigins?: ReadonlySet<string> | null
  loadOlder?: () => void
  returnToNewest?: () => void
  reducedMotion: boolean
  isLoadingMore: boolean
  historyPageError: NotificationFeedErrorCode | null
}

export function NotificationList({
  notifications,
  theme,
  onDelete,
  dismissing,
  allowedActionOrigins,
  loadOlder,
  returnToNewest,
  reducedMotion,
  isLoadingMore,
  historyPageError,
}: NotificationListProps) {
  const messages = useMessages()
  const { footer, retryButton } = createStyles(theme)
  const animateRows = !reducedMotion && notifications.length <= animatedRowLimit
  const pageButton = {
    padding: tokens.spacing.sm,
    background: retryButton.background,
    color: retryButton.color,
    borderRadius: tokens.radius.button,
    border: "1px solid rgba(255, 77, 0, 0.4)",
  }
  return (
    <ScrollAnchoredRegion
      notifications={notifications}
      role="region"
      data-sendify-list
      aria-label={messages.listRegion}
      tabIndex={0}
      onFocus={keepFocusedControlVisible}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacing.md,
        flex: 1,
        overflowY: "auto",
        position: "relative",
        overflowAnchor: "none",
        scrollbarWidth: "thin",
        scrollbarColor: `${footer.color} transparent`,
        overscrollBehaviorY: "contain",
        scrollPaddingBlock: focusInset,
        padding: focusInset,
      }}
    >
      {returnToNewest && (
        <button type="button" onClick={returnToNewest} style={pageButton}>
          {messages.backToNewest}
        </button>
      )}
      <ul
        role="list"
        aria-label={messages.title}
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
              animateMotion={animateRows}
              onDelete={onDelete}
              dismissing={dismissing.includes(notification.notificationId)}
              allowedActionOrigins={allowedActionOrigins}
            />
          ))}
        </AnimatePresence>
      </ul>
      {historyPageError && <p role="alert">{messages[historyPageError]}</p>}
      {loadOlder && (
        <button
          type="button"
          disabled={isLoadingMore}
          onClick={loadOlder}
          style={pageButton}
        >
          {isLoadingMore ? messages.loadingOlder : messages.loadOlder}
        </button>
      )}
    </ScrollAnchoredRegion>
  )
}
