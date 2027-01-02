"use client"

import { useEffect, useState, type ReactNode } from "react"
import { useQuery } from "convex/react"
import { Bell, Check, ChevronDown, LoaderCircle } from "lucide-react"
import { io } from "socket.io-client"
import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { RelativeTime } from "../RelativeTime"
import { Badge } from "../ui/badge"
import { Button } from "../ui/button"
import { Card, CardTitle } from "../ui/card"
import { useCopyToClipboard } from "../../hooks/use-copy-to-clipboard"

export type SentNotification = {
  id: string
  content: string
  buttonText?: string
  buttonUrl?: string
  acceptedAt: number
}

type Props = {
  projectId: Id<"projects">
  recipientId: string
  /** The latest accepted send to this recipient. */
  sent?: SentNotification
  socketUrl?: string
}

type RecipientSession = { recipientSession: string; expiresAt: number }

export function PreviewCard({ badge, children }: { badge?: ReactNode; children: ReactNode }) {
  return (
    <Card as="section" aria-labelledby="live-preview-heading" tone="sky" raised className="space-y-6 p-6 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle id="live-preview-heading">Live preview</CardTitle>
        {badge}
      </div>
      {children}
    </Card>
  )
}

function ProgressRow({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <p className="flex items-center gap-4 px-5 py-3.5 text-lg font-semibold not-first:border-t-[1.5px]">
      {done
        ? <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-success text-white"><Check className="size-4.5" strokeWidth={3} /></span>
        : <LoaderCircle aria-hidden="true" className="size-7 shrink-0 animate-spin" />}
      <span>{children}</span>
    </p>
  )
}

function NotificationReference({ id }: { id: string }) {
  const { copy, status } = useCopyToClipboard()

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0">Reference <code className="font-mono break-all">{id}</code></p>
        <Button type="button" variant="outline" size="sm" disabled={status === "pending"} onClick={() => void copy(id)}>
          Copy notification reference
        </Button>
      </div>
      <p role="status" className="not-empty:mt-2">
        {status === "copied" && "Notification reference copied."}
        {status === "failed" && "Could not copy the notification reference. Select and copy it manually."}
      </p>
    </div>
  )
}

export function RecipientPreview({ projectId, recipientId, sent, socketUrl }: Props) {
  const acceptedId = sent?.id
  const history = useQuery(api.notification.getPlaygroundNotifications, {
    projectId, developerUserId: recipientId,
    ...(acceptedId ? { acceptedId } : {}),
  })
  const [connection, setConnection] = useState<"connecting" | "live" | "disconnected">("connecting")
  const [retry, setRetry] = useState(0)
  const [receiptIds, setReceiptIds] = useState<string[]>([])
  const [receivedId, setReceivedId] = useState<string>()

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

  // Recent events can arrive before the send response. Once matched, keep the
  // receipt for the current send even as later events fill the recent buffer.
  const matchedReceipt = acceptedId !== undefined && receiptIds.includes(acceptedId)
  if (matchedReceipt && receivedId !== acceptedId) setReceivedId(acceptedId)
  const received = acceptedId !== undefined && (matchedReceipt || receivedId === acceptedId)
  const recovered = acceptedId !== undefined && history?.some((item) => item._id === acceptedId)

  return (
    <PreviewCard
      badge={(
        <span role="status">
          {!socketUrl ? <Badge outlined tone="peach" dot="danger">Unavailable</Badge>
            : connection === "live" ? <Badge outlined dot="success">Connected</Badge>
            : connection === "connecting" ? <Badge outlined tone="cream" dot="waiting">Connecting…</Badge>
            : <Badge outlined tone="peach" dot="danger">Disconnected</Badge>}
        </span>
      )}
    >
      {!socketUrl ? (
        <p className="text-lg">The live preview is unavailable here. Use the notification history below.</p>
      ) : connection === "disconnected" && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="min-w-0 flex-1 basis-56 text-lg">Check the notification history below, or reconnect.</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setConnection("connecting")
              setRetry((attempt) => attempt + 1)
            }}
          >
            Reconnect live preview
          </Button>
        </div>
      )}

      {sent && (received || recovered) ? (
        <div className="rounded-box border-2 bg-mint p-5">
          <div className="flex items-start justify-between gap-5">
            <p className="min-w-0 text-lg font-semibold whitespace-pre-wrap wrap-anywhere">{sent.content}</p>
            <RelativeTime time={sent.acceptedAt} className="shrink-0 py-0.5 text-soft" />
          </div>
          {sent.buttonText && sent.buttonUrl && (
            <Button asChild variant="outline" className="mt-4 h-auto min-h-11 max-w-full py-1.5 whitespace-normal">
              <a href={sent.buttonUrl} target="_blank" rel="noopener noreferrer">
                <span className="min-w-0 wrap-anywhere">{sent.buttonText}</span><span className="sr-only">(opens in a new tab)</span>
              </a>
            </Button>
          )}
        </div>
      ) : (
        <p className="rounded-box border-2 border-dashed px-5 py-8 text-center text-lg">
          {sent ? "Your notification will appear here when it arrives." : "Send a test notification to see it arrive here."}
        </p>
      )}

      <div role="status" className="overflow-hidden rounded-box not-empty:border-2 not-empty:bg-cream empty:hidden">
        {sent && (
          <>
            <ProgressRow done>Accepted</ProgressRow>
            <ProgressRow done={received || !!recovered}>
              {received ? "Received in preview" : recovered ? "Available in preview history" : "Waiting for receipt"}
            </ProgressRow>
          </>
        )}
      </div>
      {sent && <NotificationReference key={sent.id} id={sent.id} />}

      <details className="group rounded-box border-2 bg-cream">
        <summary className="flex cursor-pointer list-none items-center gap-3 rounded-box px-5 py-3.5 font-semibold [&::-webkit-details-marker]:hidden">
          <Bell aria-hidden="true" className="size-5 shrink-0" />
          <span className="min-w-0 flex-1 break-all">Notifications for {recipientId}</span>
          <ChevronDown aria-hidden="true" className="size-5 shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        {history === undefined ? (
          <p className="border-t-[1.5px] px-5 py-3.5">Loading notifications…</p>
        ) : history.length === 0 ? (
          <p className="border-t-[1.5px] px-5 py-3.5">No notifications yet.</p>
        ) : (
          <ul>
            {history.map((item) => <li key={item._id} className="border-t-[1.5px] px-5 py-3.5 wrap-anywhere">{item.content}</li>)}
          </ul>
        )}
      </details>
    </PreviewCard>
  )
}
