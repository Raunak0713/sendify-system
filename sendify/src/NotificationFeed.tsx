"use client"

import { useState, useMemo, useCallback, useEffect, useId, useLayoutEffect, useRef } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { X } from "lucide-react"
import { useNotifications } from "./hooks/useNotifications"
import { useNotificationSocket } from "./hooks/useNotificationSocket"
import { BellIcon } from "./components/BellIcon"
import { NotificationList } from "./components/NotificationList"
import { EmptyState } from "./components/EmptyState"
import { ErrorState } from "./components/ErrorState"
import { LoadingState } from "./components/LoadingState"
import { FeedFooter } from "./components/FeedFooter"
import { createStyles } from "./styles"
import type { Theme } from "./styles"
import { tokens } from "./styles"
import { createRecipientSessionSource, sessionUnavailable, type RecipientSessionProvider } from "./recipientSession"

type Align = "start" | "center" | "end"

interface NotificationFeedProps {
  /** Stable UI scope for the signed-in user. The session authorizes all requests. */
  userId: string
  /** Changes when the host switches projects while retaining the same user ID. */
  projectId?: string
  /** Omit when signed out. Keep this callback stable while the user and project are unchanged. */
  getRecipientSession?: RecipientSessionProvider
  align?: Align
  theme?: "light" | "dark"
  baseUrl?: string
  socketUrl?: string
}

function getCardLeft(align: Align): string {
  switch (align) {
    case "start":
      return "0px"
    case "end":
      return "-370px"
    case "center":
    default:
      return "50%"
  }
}

function getCardTransform(align: Align): string {
  switch (align) {
    case "center":
      return "translateX(-50%)"
    default:
      return "none"
  }
}

function NotificationFeed({
  userId,
  projectId,
  getRecipientSession,
  align = "center",
  theme = "dark",
  baseUrl,
  socketUrl,
}: NotificationFeedProps) {
  const [isCardOpen, setIsCardOpen] = useState(false)
  const panelId = useId()
  const bellRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const apiBase = useMemo(
    () => (baseUrl ?? "https://sendify.100xbuild.com").replace(/\/+$/, ""),
    [baseUrl],
  )
  const wsUrl = socketUrl ?? "https://sendify-socket.onrender.com"
  const currentTheme: Theme = theme

  // Use a distinct session source when the host identity or endpoint changes.
  const source = useMemo(
    () => createRecipientSessionSource(getRecipientSession),
    [userId, projectId, getRecipientSession, apiBase, wsUrl],
  )
  const {
    notifications,
    isLoading,
    nextCursor,
    isLoadingMore,
    historyPageError,
    loadOlder,
    error,
    deleteNotification,
    dismissalError,
    refetch,
    addNotification,
  } = useNotifications(source, apiBase)

  const reconnect = useNotificationSocket({
    source,
    enabled: error !== sessionUnavailable,
    socketUrl: wsUrl,
    onNewNotification: addNotification,
    onReconnect: refetch,
  })

  const retry = useCallback(() => {
    reconnect()
    void refetch()
  }, [reconnect, refetch])

  const styles = useMemo(() => createStyles(currentTheme), [currentTheme])

  const toggleCard = useCallback(() => {
    bellRef.current?.focus({ preventScroll: true })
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

  const cardLeft = getCardLeft(align)
  const cardTransform = getCardTransform(align)

  let cardContent: React.ReactNode
  if (isLoading) {
    cardContent = <LoadingState theme={currentTheme} />
  } else if (error) {
    cardContent = <ErrorState theme={currentTheme} message={error} onRetry={retry} />
  } else if (notifications.length === 0 && !nextCursor) {
    cardContent = <EmptyState theme={currentTheme} />
  } else {
    cardContent = (
      <NotificationList
        notifications={notifications}
        theme={currentTheme}
        onDelete={deleteNotification}
        loadOlder={nextCursor ? loadOlder : undefined}
        isLoadingMore={isLoadingMore}
        historyPageError={historyPageError}
      />
    )
  }

  return (
    <div
      style={{ position: "relative", display: "inline-block" }}
      onKeyDown={(event) => {
        if (!isCardOpen || event.key !== "Escape" || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        closeAndFocusBell()
      }}
    >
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
        aria-label="Notifications"
        aria-hidden={!isCardOpen}
      >
        <AnimatePresence>
          {isCardOpen && (
            <motion.div
              initial={{ opacity: 0, y: -20, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -20, scale: 0.95 }}
              transition={{
                duration: 0.4,
                type: "spring",
                stiffness: 300,
                damping: 25,
              }}
              style={{
                position: "absolute",
                top: "60px",
                left: cardLeft,
                transform: cardTransform,
                width: "min(420px, 90vw)",
                maxHeight: "80vh",
                minHeight: "400px",
                background: styles.card.background,
                borderRadius: styles.card.borderRadius,
                boxShadow: styles.card.boxShadow,
                padding: tokens.spacing.xl,
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                border: styles.card.border,
                backdropFilter: "blur(12px)",
                WebkitBackdropFilter: "blur(12px)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: tokens.spacing.sm, marginBottom: tokens.spacing.md }}>
                <h2 style={{ ...styles.title, margin: 0, textAlign: "start", overflowWrap: "anywhere" }}>Notifications</h2>
                <button
                  type="button"
                  aria-label="Close notifications"
                  onClick={closeAndFocusBell}
                  style={{
                    display: "grid",
                    placeItems: "center",
                    flexShrink: 0,
                    width: "32px",
                    height: "32px",
                    border: styles.card.border,
                    borderRadius: tokens.radius.button,
                    background: styles.bellIcon.background,
                    color: styles.notificationText.color,
                    cursor: "pointer",
                  }}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              {dismissalError && <p role="alert">{dismissalError}</p>}

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  flex: 1,
                  overflow: "hidden",
                  position: "relative",
                }}
              >
                {cardContent}
              </div>

              <FeedFooter theme={currentTheme} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

export { NotificationFeed }
export default NotificationFeed
