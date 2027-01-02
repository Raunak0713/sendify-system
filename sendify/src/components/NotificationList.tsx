"use client"

import { Component, createRef, useEffect, useState, type FocusEvent, type HTMLAttributes } from "react"
import { AnimatePresence } from "framer-motion"
import { NotificationItem } from "./NotificationItem"
import { useMessages, type NotificationFeedErrorCode } from "../messages"
import { createStyles, focusOutline, tokens, type Theme } from "../styles"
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
  arrivals: ReadonlySet<string>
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

// The list is mounted only while the panel is open, so ages don't tick in the background.
function useCurrentMinute(notifications: NotificationPayload[]) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [notifications])
  return now
}

export function NotificationList({
  notifications,
  arrivals,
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
  const now = useCurrentMinute(notifications)
  const styles = createStyles(theme)
  const animateRows = !reducedMotion && notifications.length <= animatedRowLimit
  const pageButton = { ...styles.secondaryButton, flexShrink: 0, margin: `${tokens.spacing.md} ${tokens.spacing.lg}` }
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
        flex: 1,
        overflowX: "hidden",
        overflowY: "auto",
        position: "relative",
        overflowAnchor: "none",
        // The region fills a clipped box, so its outline is drawn inside.
        outlineOffset: "-3px",
        scrollbarWidth: "thin",
        scrollbarColor: `${styles.colors.soft} transparent`,
        overscrollBehaviorY: "contain",
        scrollPaddingBlock: focusInset,
      }}
    >
      {returnToNewest && (
        <button type="button" onClick={returnToNewest} style={pageButton} {...focusOutline(theme)}>
          {messages.backToNewest}
        </button>
      )}
      <ul
        role="list"
        aria-label={messages.title}
        style={{ listStyle: "none", margin: 0, padding: 0 }}
      >
        <AnimatePresence mode="sync">
          {notifications.map((notification) => (
            <NotificationItem
              key={notification.notificationId}
              notification={notification}
              theme={theme}
              animateMotion={animateRows}
              isNew={arrivals.has(notification.notificationId)}
              now={now}
              onDelete={onDelete}
              dismissing={dismissing.includes(notification.notificationId)}
              allowedActionOrigins={allowedActionOrigins}
            />
          ))}
        </AnimatePresence>
      </ul>
      {historyPageError && <p role="alert" style={styles.notice}>{messages[historyPageError]}</p>}
      {loadOlder && (
        <button
          type="button"
          disabled={isLoadingMore}
          onClick={loadOlder}
          style={{ ...pageButton, opacity: isLoadingMore ? 0.6 : 1 }}
          {...focusOutline(theme)}
        >
          {isLoadingMore ? messages.loadingOlder : messages.loadOlder}
        </button>
      )}
    </ScrollAnchoredRegion>
  )
}
