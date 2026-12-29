"use client"

import { useState, useEffect, useCallback } from "react"
import type { NotificationPayload } from "../types"

type ApiNotification = {
  _id: string
  content: string
  buttonText?: string
  buttonUrl?: string
  _creationTime?: string
}

function parseNotification(notif: ApiNotification): NotificationPayload {
  return {
    notificationId: notif._id,
    content: notif.content,
    buttonText: notif.buttonText,
    buttonUrl: notif.buttonUrl,
    timestamp: notif._creationTime
      ? new Date(notif._creationTime).toISOString()
      : undefined,
  }
}

export function useNotifications(userId: string, apiBase: string) {
  const [notifications, setNotifications] = useState<NotificationPayload[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchNotifications = useCallback(async () => {
    setIsLoading(true)
    setError(null)

    try {
      const response = await fetch(`${apiBase}/api/v1/get-notifications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ developerUserId: userId }),
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }

      const data = await response.json()

      if (data.success && Array.isArray(data.notifications)) {
        setNotifications(
          data.notifications.map((n: ApiNotification) => parseNotification(n)),
        )
      } else {
        setNotifications([])
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to fetch notifications"
      setError(message)
    } finally {
      setIsLoading(false)
    }
  }, [userId, apiBase])

  useEffect(() => {
    fetchNotifications()
  }, [fetchNotifications])

  const deleteNotification = useCallback(
    async (notificationId: string) => {
      setNotifications((prev) => prev.filter((n) => n.notificationId !== notificationId))

      try {
        await fetch(`${apiBase}/api/v1/delete-notifications`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notificationId, developerUserId: userId }),
        })
      } catch (err) {
        console.error("Sendify: Failed to delete notification:", err)
      }
    },
    [apiBase, userId],
  )

  const addNotification = useCallback((notification: NotificationPayload) => {
    setNotifications((prev) => [
      {
        ...notification,
        timestamp: notification.timestamp || new Date().toISOString(),
      },
      ...prev,
    ])
  }, [])

  return {
    notifications,
    isLoading,
    error,
    deleteNotification,
    refetch: fetchNotifications,
    addNotification,
  }
}
