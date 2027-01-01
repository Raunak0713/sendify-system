"use client"

import { useCallback, useEffect, useRef } from "react"
import { io, type Socket } from "socket.io-client"
import { parseLiveNotification } from "../payloads"
import type { RecipientSession, RecipientSessionSource } from "../recipientSession"
import type { NotificationPayload } from "../types"

type UseNotificationSocketOptions = {
  source: RecipientSessionSource
  enabled: boolean
  socketUrl: string
  onNewNotification: (notification: NotificationPayload, expiresAt: number) => void
  onReconnect: () => void
}

export function useNotificationSocket({
  source,
  enabled,
  socketUrl,
  onNewNotification,
  onReconnect,
}: UseNotificationSocketOptions) {
  const currentSocket = useRef<Socket | null>(null)

  useEffect(() => {
    if (!enabled || !source.enabled) return

    let active = true
    let session: RecipientSession | undefined
    let retriedAuthorization = false
    const socket = io(socketUrl, {
      autoConnect: false,
      forceNew: true,
      auth: (callback) => {
        void source.get(session).then((next) => {
          if (!active) return
          session = next ?? undefined
          callback(next ? { recipientSession: next.recipientSession } : {})
        }, () => {
          if (active) callback({})
        })
      },
    })
    currentSocket.current = socket

    socket.on("new-notification", (data: NotificationPayload) => {
      const notification = parseLiveNotification(data)
      if (active && notification && session && session.expiresAt > Date.now()) {
        onNewNotification(notification, session.expiresAt)
      }
    })

    socket.on("connect", () => {
      retriedAuthorization = false
      onReconnect()
    })

    socket.on("connect_error", () => {
      if (!active || socket.active || !session || retriedAuthorization) return

      // Middleware refusals do not trigger Socket.IO's transport reconnection.
      retriedAuthorization = true
      socket.connect()
    })

    socket.on("disconnect", (reason) => {
      if (active && reason === "io server disconnect") socket.connect()
    })

    socket.connect()
    return () => {
      active = false
      currentSocket.current = null
      socket.removeAllListeners()
      socket.disconnect()
    }
  }, [enabled, source, socketUrl, onNewNotification, onReconnect])

  return useCallback(() => {
    const socket = currentSocket.current
    if (socket && !socket.active) socket.connect()
  }, [])
}
