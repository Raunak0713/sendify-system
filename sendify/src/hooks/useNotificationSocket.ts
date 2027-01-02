"use client"

import { useCallback, useEffect, useRef } from "react"
import { io, type Socket } from "socket.io-client"
import { parseLiveNotification, type OrderedNotification } from "../payloads"
import type { RecipientSession, RecipientSessionSource } from "../recipientSession"

export type LiveStatus = "connecting" | "synchronizing" | "live" | "offline" | "expired"

type UseNotificationSocketOptions = {
  source: RecipientSessionSource
  enabled: boolean
  socketUrl: string
  onNewNotification: (notification: OrderedNotification, expiresAt: number) => void
  onReconnect: (complete: () => void) => void
  onStatusChange: (status: LiveStatus) => void
}

export function useNotificationSocket({
  source,
  enabled,
  socketUrl,
  onNewNotification,
  onReconnect,
  onStatusChange,
}: UseNotificationSocketOptions) {
  const currentSocket = useRef<Socket | null>(null)

  useEffect(() => {
    if (!enabled || !source.enabled) return

    let active = true
    let session: RecipientSession | undefined
    let retriedAuthorization = false
    let sessionUnavailable = false
    let sessionExpired = false
    let connection = 0
    onStatusChange("connecting")
    const socket = io(socketUrl, {
      autoConnect: false,
      forceNew: true,
      // One WebSocket works behind any load balancer. Long polling sends many requests that must
      // all reach the same relay, so it is only the fallback for networks that block WebSockets.
      transports: ["websocket", "polling"],
      tryAllTransports: true,
      auth: (callback) => {
        if (!active) return
        // The transport is open and namespace authorization is still pending.
        onStatusChange("connecting")
        void source.get(session).then((next) => {
          if (!active) return
          session = next ?? undefined
          sessionUnavailable = next === null
          callback(next ? { recipientSession: next.recipientSession } : {})
        }, () => {
          if (!active) return
          sessionUnavailable = false
          session = undefined
          callback({})
        })
      },
    })
    currentSocket.current = socket

    socket.on("new-notification", (data: unknown) => {
      const notification = parseLiveNotification(data)
      if (active && notification && session && session.expiresAt > Date.now()) {
        onNewNotification(notification, session.expiresAt)
      }
    })

    socket.on("connect", () => {
      retriedAuthorization = false
      sessionExpired = false
      const acknowledged = ++connection
      // The relay acknowledges the namespace only after authorizing and
      // joining the recipient room. A live connection also needs catch-up.
      onStatusChange("synchronizing")
      onReconnect(() => {
        if (active && connection === acknowledged) onStatusChange("live")
      })
    })

    socket.on("connect_error", (error: Error & { data?: { code?: string } }) => {
      if (!active) return
      // A network that silently drops WebSockets times out before the fallback runs, so the next
      // attempt starts with long polling.
      if (error?.message === "timeout") socket.io.opts.transports = ["polling", "websocket"]
      if (socket.active || error?.data?.code === "SUBSCRIPTION_UNAVAILABLE") {
        onStatusChange("offline")
        return
      }

      // Middleware refusals do not trigger Socket.IO's transport reconnection.
      if (session && !retriedAuthorization) {
        retriedAuthorization = true
        socket.connect()
        return
      }
      onStatusChange(sessionUnavailable || session ? "expired" : "offline")
    })

    socket.on("recipient-session-expired", () => {
      sessionExpired = true
    })

    socket.on("disconnect", (reason) => {
      if (!active) return
      connection++
      onStatusChange(sessionExpired ? "connecting" : "offline")
      if (reason === "io server disconnect") socket.connect()
    })

    socket.connect()
    return () => {
      active = false
      currentSocket.current = null
      socket.removeAllListeners()
      socket.disconnect()
    }
  }, [enabled, source, socketUrl, onNewNotification, onReconnect, onStatusChange])

  return useCallback(() => {
    const socket = currentSocket.current
    if (!socket || socket.connected) return
    if (socket.active) socket.disconnect()
    socket.connect()
  }, [])
}
