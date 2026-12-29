"use client"

import { useEffect, useRef } from "react"
import { io } from "socket.io-client"
import type { NotificationPayload } from "../types"

type UseNotificationSocketOptions = {
  userId: string
  socketUrl: string
  onNewNotification: (notification: NotificationPayload) => void
  onReconnect: () => void
}

export function useNotificationSocket({
  userId,
  socketUrl,
  onNewNotification,
  onReconnect,
}: UseNotificationSocketOptions) {
  const onNewNotificationRef = useRef(onNewNotification)
  onNewNotificationRef.current = onNewNotification

  const onReconnectRef = useRef(onReconnect)
  onReconnectRef.current = onReconnect

  useEffect(() => {
    const socket = io(socketUrl)

    socket.emit("register", userId)

    socket.on("new-notification", (data: NotificationPayload) => {
      if (!data.notificationId) return
      onNewNotificationRef.current(data)
    })

    socket.on("connect", () => {
      onReconnectRef.current()
    })

    return () => {
      socket.disconnect()
    }
  }, [userId, socketUrl])
}
