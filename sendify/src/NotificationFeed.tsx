"use client"

import { useState, useMemo, useCallback, useEffect, useId, useLayoutEffect, useRef } from "react"
import { motion, AnimatePresence, useDragControls } from "framer-motion"
import { X } from "lucide-react"
import { useNotifications } from "./hooks/useNotifications"
import { useNotificationSocket, type LiveStatus } from "./hooks/useNotificationSocket"
import { useForcedColors, usePrefersReducedMotion } from "./hooks/useMediaPreference"
import { BellIcon } from "./components/BellIcon"
import { NotificationAnnouncements } from "./components/NotificationAnnouncements"
import { NotificationList } from "./components/NotificationList"
import { EmptyState } from "./components/EmptyState"
import { ErrorState } from "./components/ErrorState"
import { LoadingState } from "./components/LoadingState"
import { FeedFooter } from "./components/FeedFooter"
import { MessagesContext, resolveMessages, type NotificationFeedError, type NotificationFeedMessages } from "./messages"
import { createStyles, focusOutline, visuallyHidden, type Theme } from "./styles"
import { createRecipientSessionSource, sessionUnavailable, type RecipientSessionProvider } from "./recipientSession"

type Align = "start" | "center" | "end"

export type NotificationFeedProps = {
  /** Stable UI scope for the signed-in user. The session authorizes all requests. */
  userId: string
  /** Changes when the host switches projects while retaining the same user ID. */
  projectId?: string
  /** Omit when signed out. Keep this callback stable while the user and project are unchanged. */
  getRecipientSession?: RecipientSessionProvider
  /** Panel alignment to the bell, following the page's text direction. Defaults to `center`. */
  align?: Align
  /** Defaults to `dark`. */
  theme?: "light" | "dark"
  /** REST API address. Defaults to the hosted Sendify API. */
  baseUrl?: string
  /** Relay address. Self-hosting needs this and `baseUrl`, unless `realtime` is `false`. */
  socketUrl?: string
  /** Set `false` for a history-only feed with no relay connection. */
  realtime?: boolean
  /** Set `false` to suspend history and relay traffic until the host is ready. */
  enabled?: boolean
  /** HTTPS origins allowed for notification action links. Defaults to any HTTPS origin. */
  allowedActionOrigins?: string[]
  /** Replaces any of the feed's English text. Keep this object stable between renders. */
  messages?: Partial<NotificationFeedMessages>
  /** Receives a safe code for each failed request, for the host's own logs. */
  onError?: (error: NotificationFeedError) => void
}

const liveStatusMessages = {
  connecting: "liveConnecting",
  synchronizing: "liveSynchronizing",
  live: "liveOn",
  offline: "liveOffline",
  expired: "liveExpired",
} as const satisfies Record<LiveStatus, keyof NotificationFeedMessages>

const panelWidth = 420
const panelHeight = 400
const viewportInset = 8
const anchorGap = 12
const minimumSideHeight = 220
const sheetMargin = 16
const sheetHeight = 455
const sheetCloseDistance = 80
const sheetCloseVelocity = 500

/** Pages too narrow for the panel and its margins show a sheet. The layout width ignores pinch zoom. */
function usesSheet(ownerDocument: Document | undefined) {
  const width = ownerDocument?.documentElement.clientWidth || ownerDocument?.defaultView?.innerWidth
  return width !== undefined && width < panelWidth + 2 * sheetMargin
}

function positionPanel(panel: HTMLDivElement, anchor: HTMLDivElement, align: Align) {
  const viewportWindow = panel.ownerDocument.defaultView
  if (!viewportWindow) return

  const viewport = viewportWindow.visualViewport
  const viewportLeft = viewport?.offsetLeft ?? 0
  const viewportTop = viewport?.offsetTop ?? 0
  const viewportWidth = viewport?.width ?? viewportWindow.innerWidth
  const viewportHeight = viewport?.height ?? viewportWindow.innerHeight
  const minLeft = viewportLeft + viewportInset
  const minTop = viewportTop + viewportInset
  const maxRight = viewportLeft + viewportWidth - viewportInset
  const maxBottom = viewportTop + viewportHeight - viewportInset

  const pointer = panel.querySelector<HTMLElement>("[data-sendify-pointer]")
  if (usesSheet(panel.ownerDocument)) {
    const height = Math.min(sheetHeight, viewportHeight - viewportInset)
    panel.style.left = `${viewportLeft}px`
    panel.style.top = `${viewportTop + viewportHeight - height}px`
    panel.style.width = `${viewportWidth}px`
    panel.style.height = `${height}px`
    if (pointer) pointer.style.display = "none"
    return
  }

  const anchorRect = anchor.getBoundingClientRect()
  const width = Math.max(0, Math.min(panelWidth, maxRight - minLeft))
  const rtl = viewportWindow.getComputedStyle(anchor).direction === "rtl"
  let desiredLeft = anchorRect.left + (anchorRect.width - width) / 2
  if (align === "start") desiredLeft = rtl ? anchorRect.right - width : anchorRect.left
  if (align === "end") desiredLeft = rtl ? anchorRect.left : anchorRect.right - width

  const below = maxBottom - (anchorRect.bottom + anchorGap)
  const above = anchorRect.top - anchorGap - minTop
  const opensBelow = below >= panelHeight || below >= above
  const sideHeight = opensBelow ? below : above
  // A short viewport may have too little room on either side of a centered bell.
  // Use the viewport itself in that case so the content still has room to scroll.
  const overlaysAnchor = sideHeight < minimumSideHeight
  const availableHeight = overlaysAnchor ? maxBottom - minTop : sideHeight
  const height = Math.max(0, Math.min(panelHeight, availableHeight))
  const desiredTop = opensBelow ? anchorRect.bottom + anchorGap : anchorRect.top - anchorGap - height

  const left = Math.max(minLeft, Math.min(desiredLeft, maxRight - width))
  panel.style.left = `${left}px`
  panel.style.top = `${Math.max(minTop, Math.min(desiredTop, maxBottom - height))}px`
  panel.style.width = `${width}px`
  panel.style.height = `${height}px`

  if (!pointer) return
  // The pointer sits on the edge that faces the bell, clear of the rounded corners.
  const center = anchorRect.left + anchorRect.width / 2 - left
  pointer.style.display = overlaysAnchor ? "none" : "block"
  pointer.style.left = `${Math.max(18, Math.min(center - 10, width - 38))}px`
  pointer.style.top = opensBelow ? "-9px" : ""
  pointer.style.bottom = opensBelow ? "" : "-9px"
  pointer.style.transform = opensBelow ? "rotate(45deg)" : "rotate(225deg)"
}

function NotificationFeed({
  userId,
  projectId,
  getRecipientSession,
  align = "center",
  theme = "dark",
  baseUrl,
  socketUrl,
  realtime = true,
  enabled = true,
  allowedActionOrigins,
  messages: hostMessages,
  onError,
}: NotificationFeedProps) {
  if (realtime && (baseUrl === undefined) !== (socketUrl === undefined)) {
    throw new Error("Sendify: self-hosting needs both baseUrl and socketUrl. Pass realtime={false} for a history-only feed")
  }
  const messages = useMemo(() => resolveMessages(hostMessages), [hostMessages])
  const [isCardOpen, setIsCardOpen] = useState(false)
  const [isSheet, setIsSheet] = useState(false)
  const sheetDrag = useDragControls()
  const panelId = useId()
  const anchorRef = useRef<HTMLDivElement>(null)
  const bellRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const pendingDismissalFocus = useRef<{ id: string; index: number } | null>(null)
  const prefersReducedMotion = usePrefersReducedMotion()
  const forcedColors = useForcedColors()

  const apiBase = useMemo(
    () => (baseUrl ?? "https://sendify.100xbuild.com").replace(/\/+$/, ""),
    [baseUrl],
  )
  const wsUrl = realtime ? socketUrl ?? "https://sendify-socket.onrender.com" : null
  const currentTheme: Theme = theme

  // Use a distinct session source when the host identity or endpoint changes.
  const source = useMemo(
    () => createRecipientSessionSource(getRecipientSession, { suspended: !enabled }),
    [userId, projectId, getRecipientSession, apiBase, wsUrl, enabled],
  )
  const {
    notifications,
    liveArrivalCount,
    isLoading,
    hasLoadedHistory,
    nextCursor,
    browsingOlder,
    isLoadingMore,
    historyPageError,
    loadOlder,
    error,
    deleteNotification,
    dismissalError,
    dismissing,
    refetch,
    catchUp,
    addNotification,
    arrivals,
    clearArrivals,
  } = useNotifications(source, apiBase, onError)

  const [liveConnection, setLiveConnection] = useState<{
    source: typeof source
    status: LiveStatus
  }>()

  const updateLiveStatus = useCallback((status: LiveStatus) => {
    setLiveConnection({ source, status })
  }, [source])

  const socketStatus = liveConnection?.source === source ? liveConnection.status : "connecting"
  const liveStatus = wsUrl !== null && !source.suspended
    ? error === sessionUnavailable ? "expired" : socketStatus
    : null
  const connectionLost = liveStatus === "offline" || liveStatus === "expired"
  const liveAnnouncement = isCardOpen && connectionLost ? messages[liveStatusMessages[liveStatus]] : null

  const reconnect = useNotificationSocket({
    source,
    enabled: source.enabled && wsUrl !== null && error !== sessionUnavailable,
    socketUrl: wsUrl ?? "",
    onNewNotification: addNotification,
    onReconnect: catchUp,
    onStatusChange: updateLiveStatus,
  })

  const retry = useCallback(() => {
    reconnect()
    void refetch()
  }, [reconnect, refetch])

  const returnToNewest = useCallback(() => {
    const region = panelRef.current?.querySelector<HTMLElement>("[data-sendify-list]")
    if (region) {
      region.focus({ preventScroll: true })
      region.scrollTop = 0
    }
    void refetch()
  }, [refetch])

  const dismiss = useCallback((notificationId: string) => {
    if (dismissing.includes(notificationId)) return
    const controls = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>("[data-sendify-dismiss]") ?? [],
    )
    const index = controls.findIndex(
      (control) => control.getAttribute("data-sendify-dismiss") === notificationId,
    )
    if (index >= 0) pendingDismissalFocus.current = { id: notificationId, index }
    void deleteNotification(notificationId).then((removed) => {
      if (!removed && pendingDismissalFocus.current?.id === notificationId) {
        pendingDismissalFocus.current = null
      }
    })
  }, [deleteNotification, dismissing])

  // Removing the focused row drops focus to the body, so restore it to the next
  // row, the previous row, or the panel heading once the removal commits. The
  // exiting row can still be mounted during its exit animation, so the target is
  // chosen from the confirmed list rather than the rendered controls.
  useLayoutEffect(() => {
    const pending = pendingDismissalFocus.current
    if (!pending) return
    if (notifications.some((item) => item.notificationId === pending.id)) return
    pendingDismissalFocus.current = null
    const controls = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>("[data-sendify-dismiss]") ?? [],
    ).filter((control) => control.getAttribute("data-sendify-dismiss") !== pending.id)
    const next = controls[Math.min(pending.index, controls.length - 1)]
    if (next) next.focus()
    else headingRef.current?.focus()
  }, [notifications])

  const actionOrigins = useMemo(() => {
    if (allowedActionOrigins === undefined) return null
    const origins = new Set<string>()
    for (const entry of allowedActionOrigins) {
      let url: URL
      try {
        url = new URL(entry)
      } catch {
        throw new Error("Sendify: allowedActionOrigins entries must be absolute https origins")
      }
      if (url.protocol !== "https:" || !url.hostname) {
        throw new Error("Sendify: allowedActionOrigins entries must be absolute https origins")
      }
      origins.add(url.origin)
    }
    return origins
  }, [allowedActionOrigins])

  const styles = useMemo(() => createStyles(currentTheme), [currentTheme])

  const toggleCard = useCallback(() => {
    bellRef.current?.focus({ preventScroll: true })
    setIsSheet(usesSheet(bellRef.current?.ownerDocument))
    setIsCardOpen((prev) => !prev)
  }, [])

  const closeAndFocusBell = useCallback(() => {
    bellRef.current?.focus({ preventScroll: true })
    setIsCardOpen(false)
  }, [])

  useLayoutEffect(() => {
    panelRef.current?.toggleAttribute("inert", !isCardOpen)
  }, [isCardOpen])

  useEffect(() => {
    if (!isCardOpen) return
    const ownerDocument = panelRef.current?.ownerDocument
    if (!ownerDocument) return

    function dismissOnOutsidePointer(event: PointerEvent) {
      const path = event.composedPath()
      if (bellRef.current && path.includes(bellRef.current)) return
      if (panelRef.current && path.includes(panelRef.current)) return
      setIsCardOpen(false)
    }

    ownerDocument.addEventListener("pointerdown", dismissOnOutsidePointer, true)
    return () => ownerDocument.removeEventListener("pointerdown", dismissOnOutsidePointer, true)
  }, [isCardOpen])

  useLayoutEffect(() => {
    if (!isCardOpen) return
    const anchor = anchorRef.current
    const panel = panelRef.current
    const viewportWindow = panel?.ownerDocument.defaultView
    if (!anchor || !panel || !viewportWindow) return

    function updatePosition() {
      if (!panel || !anchor) return
      setIsSheet(usesSheet(panel.ownerDocument))
      positionPanel(panel, anchor, align)
    }

    updatePosition()
    // Manual popovers enter the browser's top layer without reparenting the
    // controls, so clipped hosts still get the original document tab order.
    if (typeof panel.showPopover === "function" && !panel.matches(":popover-open")) {
      panel.showPopover()
    }

    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(updatePosition) : null
    observer?.observe(anchor)
    viewportWindow.addEventListener("scroll", updatePosition, true)
    viewportWindow.addEventListener("resize", updatePosition)
    viewportWindow.visualViewport?.addEventListener("resize", updatePosition)
    viewportWindow.visualViewport?.addEventListener("scroll", updatePosition)

    return () => {
      observer?.disconnect()
      viewportWindow.removeEventListener("scroll", updatePosition, true)
      viewportWindow.removeEventListener("resize", updatePosition)
      viewportWindow.visualViewport?.removeEventListener("resize", updatePosition)
      viewportWindow.visualViewport?.removeEventListener("scroll", updatePosition)
    }
  }, [align, isCardOpen, isSheet])

  // Closing the panel marks what it showed as seen.
  const wasCardOpen = useRef(false)
  useEffect(() => {
    if (wasCardOpen.current && !isCardOpen) clearArrivals()
    wasCardOpen.current = isCardOpen
  }, [clearArrivals, isCardOpen])

  const hideExitedPanel = useCallback(() => {
    const panel = panelRef.current
    // An earlier exit can finish after the bell has already reopened the panel.
    if (panel?.getAttribute("aria-hidden") === "true" &&
        typeof panel.hidePopover === "function" && panel.matches(":popover-open")) {
      panel.hidePopover()
    }
  }, [])

  let cardContent: React.ReactNode
  if (isLoading && !hasLoadedHistory) {
    cardContent = <LoadingState theme={currentTheme} />
  } else if (error && (error === sessionUnavailable || notifications.length === 0)) {
    cardContent = <ErrorState theme={currentTheme} message={messages[error]} onRetry={retry} />
  } else if (notifications.length === 0 && !nextCursor) {
    cardContent = <EmptyState theme={currentTheme} />
  } else {
    cardContent = (
      <NotificationList
        notifications={notifications}
        arrivals={arrivals}
        theme={currentTheme}
        onDelete={dismiss}
        dismissing={dismissing}
        allowedActionOrigins={actionOrigins}
        loadOlder={nextCursor ? loadOlder : undefined}
        returnToNewest={browsingOlder ? returnToNewest : undefined}
        reducedMotion={prefersReducedMotion}
        isLoadingMore={isLoadingMore}
        historyPageError={historyPageError}
      />
    )
  }

  // A failed refresh keeps the confirmed list and reports the degraded sync.
  const syncFailed = Boolean(error) && error !== sessionUnavailable && notifications.length > 0
  const initialLoadStatus = isLoading ? messages.loading : error && messages[error]
  const loadingStatus = isCardOpen && !hasLoadedHistory ? initialLoadStatus : null

  return (
    <MessagesContext.Provider value={messages}>
      <div
        ref={anchorRef}
        style={{ position: "relative", display: "inline-block" }}
        onKeyDown={(event) => {
          if (!isCardOpen || event.key !== "Escape" || event.defaultPrevented) return
          event.preventDefault()
          event.stopPropagation()
          closeAndFocusBell()
        }}
      >
        <span role="status" style={visuallyHidden}>{loadingStatus}</span>
        <span role="status" aria-label={messages.connectionRegion} style={visuallyHidden}>
          {liveAnnouncement}
        </span>

        <BellIcon
          count={notifications.length}
          theme={currentTheme}
          expanded={isCardOpen}
          panelId={panelId}
          buttonRef={bellRef}
          onClick={toggleCard}
        />

        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={messages.title}
          aria-hidden={!isCardOpen}
          popover="manual"
          style={{
            position: "fixed",
            inset: "auto",
            zIndex: 1000,
            margin: 0,
            padding: 0,
            border: 0,
            overflow: "visible",
            background: "transparent",
            color: "inherit",
            pointerEvents: isCardOpen ? "auto" : "none",
          }}
        >
          <AnimatePresence onExitComplete={hideExitedPanel}>
            {isCardOpen && (
              <motion.div
                initial={prefersReducedMotion ? false : isSheet ? { y: "100%" } : { opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={prefersReducedMotion
                  ? { opacity: 0, transition: { duration: 0 } }
                  : isSheet
                    ? { y: "100%", transition: { duration: 0.2, ease: "easeIn" } }
                    : { opacity: 0, scale: 0.95 }}
                transition={prefersReducedMotion
                  ? { duration: 0 }
                  : isSheet
                    ? { duration: 0.28, ease: "easeOut" }
                    : {
                      duration: 0.4,
                      type: "spring",
                      stiffness: 300,
                      damping: 25,
                    }}
                drag={isSheet ? "y" : false}
                dragControls={sheetDrag}
                dragListener={false}
                dragConstraints={{ top: 0, bottom: 0 }}
                dragElastic={{ top: 0, bottom: 1 }}
                onDragEnd={(_event, { offset, velocity }) => {
                  if (offset.y > sheetCloseDistance || velocity.y > sheetCloseVelocity) closeAndFocusBell()
                }}
                style={isSheet ? { ...styles.card, ...styles.sheet } : styles.card}
              >
                <span data-sendify-pointer aria-hidden="true" style={styles.pointer} />
                {isSheet && (
                  <div aria-hidden="true" style={styles.handle} onPointerDown={(event) => sheetDrag.start(event)}>
                    <div style={styles.handleBar} />
                  </div>
                )}
                <div style={styles.header}>
                  <h2 ref={headingRef} tabIndex={-1} style={styles.title}>{messages.title}</h2>
                  <button
                    type="button"
                    aria-label={messages.close}
                    onClick={closeAndFocusBell}
                    style={{ ...styles.iconButton, borderColor: "transparent" }}
                    {...focusOutline(currentTheme, forcedColors ? "2px solid Highlight" : undefined)}
                  >
                    <X size={22} aria-hidden="true" />
                  </button>
                </div>
                {dismissalError && <p role="alert" style={styles.notice}>{messages[dismissalError]}</p>}

                <div
                  aria-busy={isLoading}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    flex: "1 1 0",
                    minHeight: 0,
                    overflow: "hidden",
                    position: "relative",
                  }}
                >
                  {syncFailed && error && (
                    <div role="status" style={{ ...styles.notice, borderBottom: styles.card.border }}>
                      <span>{messages[error]}</span>
                      <button
                        type="button"
                        aria-label={messages.retryLabel}
                        onClick={retry}
                        style={{ ...styles.secondaryButton, flexShrink: 0 }}
                        {...focusOutline(currentTheme)}
                      >
                        {messages.retry}
                      </button>
                    </div>
                  )}
                  {cardContent}
                </div>

                {/* A healthy connection needs no visible notice, but stays readable to screen readers. */}
                {liveStatus && (
                  <div style={connectionLost ? { ...styles.notice, borderTop: styles.card.border } : visuallyHidden}>
                    <span>{messages[liveStatusMessages[liveStatus]]}</span>
                    {connectionLost && !error && (
                      <button
                        type="button"
                        onClick={reconnect}
                        style={{ ...styles.secondaryButton, flexShrink: 0 }}
                        {...focusOutline(currentTheme)}
                      >
                        {messages.reconnect}
                      </button>
                    )}
                  </div>
                )}

                <FeedFooter theme={currentTheme} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <NotificationAnnouncements
          source={source}
          liveArrivalCount={liveArrivalCount}
          enabled={source.enabled && error !== sessionUnavailable}
        />
      </div>
    </MessagesContext.Provider>
  )
}

export { NotificationFeed }
export default NotificationFeed
