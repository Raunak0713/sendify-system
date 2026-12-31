"use client"

import { useEffect, useState } from "react"
import { useQuery } from "convex/react"
import { Bell } from "lucide-react"
import { io } from "socket.io-client"
import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { Button } from "../ui/button"

type Props = {
  projectId: Id<"projects">
  recipientId: string
  acceptedId?: string
  socketUrl?: string
}

type RecipientSession = { recipientSession: string; expiresAt: number }

export function RecipientPreview({ projectId, recipientId, acceptedId, socketUrl }: Props) {
  const history = useQuery(api.notification.getPlaygroundNotifications, {
    projectId, developerUserId: recipientId,
    ...(acceptedId ? { acceptedId } : {}),
  })
  const [connection, setConnection] = useState<"connecting" | "live" | "disconnected">("connecting")
  const [retry, setRetry] = useState(0)
  const [receiptIds, setReceiptIds] = useState<string[]>([])

  useEffect(() => {
    if (!socketUrl) return
    const lifetime = new AbortController()
    let session: RecipientSession | undefined
    let refreshedAfterRefusal = false
    const socket = io(socketUrl, {
      autoConnect: false,
      forceNew: true,
      reconnectionAttempts: 3,
      transports: ["websocket"],
      auth: (callback) => {
        async function authenticate() {
          if (!session || session.expiresAt <= Date.now()) {
            const response = await fetch("/api/v1/recipient-session", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ projectId, developerUserId: recipientId }),
              signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(5_000)]),
            })
            if (!response.ok) throw new Error("Recipient session unavailable")
            session = await response.json() as RecipientSession
          }
          if (!lifetime.signal.aborted) callback({ recipientSession: session.recipientSession })
        }
        void authenticate().catch(() => {
          if (lifetime.signal.aborted) return
          socket.disconnect()
          setConnection("disconnected")
        })
      },
    })

    socket.on("connect", () => {
      refreshedAfterRefusal = false
      setConnection("live")
    })
    socket.on("connect_error", () => {
      setConnection("disconnected")
      if (!socket.active && session && !refreshedAfterRefusal) {
        // Socket.IO does not automatically retry a refused session.
        session = undefined
        refreshedAfterRefusal = true
        socket.connect()
      }
    })
    socket.on("disconnect", (reason) => {
      setConnection("disconnected")
      if (reason === "io server disconnect" && session && session.expiresAt <= Date.now()) socket.connect()
    })
    socket.on("new-notification", (receipt: { notificationId?: string } | undefined) => {
      const notificationId = receipt?.notificationId
      if (typeof notificationId === "string") {
        setReceiptIds((ids) => ids.includes(notificationId) ? ids : [notificationId, ...ids].slice(0, 10))
      }
    })

    // Wait for recipient edits to settle before requesting a scoped session.
    const connect = window.setTimeout(() => socket.connect(), 300)
    return () => {
      lifetime.abort()
      window.clearTimeout(connect)
      socket.removeAllListeners().disconnect()
    }
  }, [projectId, recipientId, retry, socketUrl])

  const received = acceptedId !== undefined && receiptIds.includes(acceptedId)
  const recovered = acceptedId !== undefined && history?.some((item) => item._id === acceptedId)

  return (
    <div className="w-full max-w-sm">
      <p role="status" className="mb-2 text-sm text-[#9A9A9A]">
        {!socketUrl ? "Live preview is unavailable. Notification history is available below."
          : connection === "live" ? "Live preview connected."
          : connection === "connecting" ? "Connecting live preview…"
          : "Live preview disconnected. Check notification history or reconnect."}
      </p>
      {socketUrl && connection === "disconnected" && (
        <Button
          variant="outline"
          className="mb-3"
          onClick={() => {
            setConnection("connecting")
            setRetry((attempt) => attempt + 1)
          }}
        >
          Reconnect live preview
        </Button>
      )}
      {acceptedId && (
        <p role="status" className="mb-3 text-sm text-white">
          {received ? "Test received live."
            : recovered ? "Test accepted and available in history."
            : "Test accepted. Waiting for it to appear in the preview…"}
        </p>
      )}
      <details className="rounded-xl border border-white/10 p-4">
        <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <Bell size={16} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 break-all">Notifications for {recipientId}</span>
        </summary>
        {history === undefined ? (
          <p className="mt-4 text-sm text-[#9A9A9A]">Loading notifications…</p>
        ) : history.length === 0 ? (
          <p className="mt-4 text-sm text-[#9A9A9A]">No notifications yet.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {history.map((item) => <li key={item._id} className="break-words text-sm">{item.content}</li>)}
          </ul>
        )}
      </details>
    </div>
  )
}
