import express, { type ErrorRequestHandler, type NextFunction, type Request, type Response } from "express"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { randomUUID, timingSafeEqual } from "node:crypto"
import { Server } from "socket.io"
import { readBrowserOrigins } from "./browser-origins"

export type RecipientScope = {
  projectId: string
  developerUserId: string
  expiresAt: number
}

export type Publication = {
  outboxId: string
  attempt: number
  projectId: string
  notificationId: string
  userIds: string[]
  content: string
  timestamp?: number
  buttonText?: string
  buttonUrl?: string
}

const sessionRecheckMs = 30_000

type RoutingSummary = { offeredRecipientCount: number; offlineRecipientCount: number }

type RelayOptions = {
  publisherToken: string
  frontendOrigin?: string
  requireBrowserOrigin?: boolean
  resolveRecipient: (token: string) => Promise<RecipientScope | null>
  authorizePublication: (publication: Publication) => Promise<boolean>
}

function roomFor(projectId: string, developerUserId: string) {
  return JSON.stringify([projectId, developerUserId])
}

function publisherAuthorized(header: string | undefined, publisherToken: string) {
  const supplied = Buffer.from(header ?? "")
  const expected = Buffer.from(`Bearer ${publisherToken}`)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

type PublicationErrorCode =
  | "INVALID_PUBLICATION"
  | "PUBLISHER_UNAUTHORIZED"
  | "PUBLICATION_FORBIDDEN"
  | "RELAY_UNAVAILABLE"

function publicationError(res: Response, status: number, code: PublicationErrorCode, error: string) {
  res.status(status).json({ code, error, retryable: code === "RELAY_UNAVAILABLE", requestId: res.get("X-Request-Id") })
}

const handlePublicationError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error)
    return
  }
  if (error?.status >= 400 && error?.status < 500) {
    publicationError(res, error.status === 413 ? 413 : 400, "INVALID_PUBLICATION", "Invalid publication")
    return
  }
  publicationError(res, 503, "RELAY_UNAVAILABLE", "Live routing unavailable")
}

export function createRelay({
  publisherToken, frontendOrigin, requireBrowserOrigin = false, resolveRecipient, authorizePublication,
}: RelayOptions) {
  if (!publisherToken) throw new Error("SOCKET_PUBLISHER_TOKEN is required")
  const browserOrigins = readBrowserOrigins(frontendOrigin, requireBrowserOrigin)

  // The worker can retry after fanout if it misses the relay response.
  const recentlyPublished = new Map<string, { expiresAt: number; routing: RoutingSummary }>()
  const replayWindow = 10 * 60_000
  const maxRecentPublications = 50_000

  const app = express()
  const server = createServer(app)
  const io = new Server(server, {
    cors: {
      origin: (origin, callback) => callback(null, origin !== undefined && browserOrigins.has(origin)),
      methods: ["GET", "POST"],
    },
  })
  io.engine.use((req: IncomingMessage, _res: ServerResponse, next: (error?: Error) => void) => {
    // Apply the same admission rule to polling requests and WebSocket handshakes/upgrades.
    const origin = req.headers.origin
    if (origin !== undefined && !browserOrigins.has(origin)) return next(new Error("Origin denied"))
    next()
  })

  const subscriptionDenied = () => Object.assign(new Error("Unauthorized"), {
    data: { code: "RECIPIENT_SESSION_REQUIRED" },
  })

  io.use(async (socket, next) => {
    const { recipientSession } = socket.handshake.auth
    if (typeof recipientSession !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(recipientSession)) {
      return next(subscriptionDenied())
    }

    try {
      const scope = await resolveRecipient(recipientSession)
      if (!scope || !Number.isFinite(scope.expiresAt) || scope.expiresAt <= Date.now()) return next(subscriptionDenied())

      // Namespace acknowledgement must follow verified room membership.
      await socket.join(roomFor(scope.projectId, scope.developerUserId))
      if (scope.expiresAt <= Date.now()) return next(subscriptionDenied())

      socket.data.scope = scope
      return next()
    } catch {
      return next(Object.assign(new Error("Subscription temporarily unavailable"), {
        data: { code: "SUBSCRIPTION_UNAVAILABLE" },
      }))
    }
  })

  io.on("connection", (socket) => {
    const scope: RecipientScope = socket.data.scope
    const { recipientSession } = socket.handshake.auth
    const endSession = () => {
      socket.emit("recipient-session-expired")
      socket.disconnect()
    }
    const expiry = setTimeout(endSession, Math.min(2_147_483_647, Math.max(0, scope.expiresAt - Date.now())))
    let recheck: ReturnType<typeof setTimeout> | undefined
    socket.once("disconnect", () => {
      clearTimeout(expiry)
      clearTimeout(recheck)
    })

    function scheduleRecheck(checkedAt: number) {
      const nextCheck = checkedAt + sessionRecheckMs
      if (nextCheck < scope.expiresAt) recheck = setTimeout(revalidate, Math.max(0, nextCheck - Date.now()))
    }

    async function revalidate() {
      const checkedAt = Date.now()
      try {
        const active = await resolveRecipient(recipientSession)
        if (!socket.connected) return
        if (!active || active.projectId !== scope.projectId || active.developerUserId !== scope.developerUserId ||
            active.expiresAt !== scope.expiresAt || scope.expiresAt <= Date.now()) {
          endSession()
          return
        }
        scheduleRecheck(checkedAt)
      } catch {
        // Stop live offers while authorization is unavailable. A reconnect must authorize again.
        socket.disconnect()
      }
    }

    scheduleRecheck(Date.now())
  })

  app.post(
    "/send-notification",
    (req: Request, res: Response, next: NextFunction) => {
      const allowed = publisherAuthorized(req.get("authorization"), publisherToken)
      const incomingId = req.get("x-request-id")
      const requestId = allowed && incomingId && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(incomingId)
        ? incomingId : randomUUID()
      res.set("X-Request-Id", requestId)
      if (!allowed) {
        publicationError(res, 401, "PUBLISHER_UNAUTHORIZED", "Unauthorized")
        return
      }
      res.once("finish", () => console.info({ operation: "notification-relay-publication", requestId, status: res.statusCode }))
      next()
    },
    express.json({ limit: "200kb" }),
    async (req: Request, res: Response) => {
      const { outboxId, attempt, projectId, notificationId, userIds, content, buttonText, buttonUrl, timestamp } = req.body ?? {}
      if (typeof outboxId !== "string" || !outboxId ||
          typeof attempt !== "number" || !Number.isSafeInteger(attempt) || attempt < 1 ||
          typeof projectId !== "string" || !projectId ||
          typeof notificationId !== "string" || !notificationId ||
          typeof content !== "string" ||
          (timestamp !== undefined && (typeof timestamp !== "number" || !Number.isFinite(timestamp))) ||
          !Array.isArray(userIds) || !userIds.length || userIds.length > 100 ||
          userIds.some((id) => typeof id !== "string" || !id || id.length > 256) ||
          (buttonText !== undefined && typeof buttonText !== "string") ||
          (buttonUrl !== undefined && typeof buttonUrl !== "string")) {
        publicationError(res, 400, "INVALID_PUBLICATION", "Invalid publication")
        return
      }

      try {
        const publication = { outboxId, attempt, projectId, notificationId, userIds, content, buttonText, buttonUrl, timestamp }
        if (!(await authorizePublication(publication))) {
          publicationError(res, 403, "PUBLICATION_FORBIDDEN", "Publication not authorized")
          return
        }
      } catch {
        publicationError(res, 503, "RELAY_UNAVAILABLE", "Live routing unavailable")
        return
      }

      const now = Date.now()
      for (const [id, { expiresAt }] of recentlyPublished) {
        if (expiresAt > now) break
        recentlyPublished.delete(id)
      }
      const recent = recentlyPublished.get(notificationId)
      if (recent) {
        res.status(200).json({ message: "Live routing processed", notificationId, routing: recent.routing })
        return
      }
      if (recentlyPublished.size >= maxRecentPublications) {
        const oldest = recentlyPublished.keys().next().value
        if (oldest !== undefined) recentlyPublished.delete(oldest)
      }
      const recipients = new Set<string>(userIds)
      let offeredRecipientCount = 0
      for (const userId of recipients) {
        let offered = false
        const room = io.sockets.adapter.rooms.get(roomFor(projectId, userId))
        for (const socketId of room ?? []) {
          const socket = io.sockets.sockets.get(socketId)
          if (socket && socket.data.scope.expiresAt > now) {
            socket.emit("new-notification", { notificationId, content, buttonText, buttonUrl, timestamp })
            offered = true
          }
        }
        if (offered) offeredRecipientCount++
      }

      const routing = { offeredRecipientCount, offlineRecipientCount: recipients.size - offeredRecipientCount }
      recentlyPublished.set(notificationId, { expiresAt: now + replayWindow, routing })
      res.status(200).json({ message: "Live routing processed", notificationId, routing })
    },
    handlePublicationError,
  )

  return { server, io }
}
