import express from "express"
import { createServer } from "node:http"
import { timingSafeEqual } from "node:crypto"
import { Server } from "socket.io"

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

type RoutingSummary = { offeredRecipientCount: number; offlineRecipientCount: number }

type RelayOptions = {
  publisherToken: string
  frontendOrigin: string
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

export function createRelay({ publisherToken, frontendOrigin, resolveRecipient, authorizePublication }: RelayOptions) {
  if (!publisherToken) throw new Error("SOCKET_PUBLISHER_TOKEN is required")

  // The worker can retry after fanout if it misses the relay response.
  const recentlyPublished = new Map<string, { expiresAt: number; routing: RoutingSummary }>()
  const replayWindow = 10 * 60_000
  const maxRecentPublications = 50_000

  const app = express()
  const server = createServer(app)
  const io = new Server(server, {
    cors: { origin: frontendOrigin, methods: ["GET", "POST"] },
  })

  io.use(async (socket, next) => {
    const { recipientSession } = socket.handshake.auth
    if (typeof recipientSession !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(recipientSession)) {
      return next(new Error("Unauthorized"))
    }

    try {
      const scope = await resolveRecipient(recipientSession)
      if (!scope || scope.expiresAt <= Date.now()) return next(new Error("Unauthorized"))

      // Namespace acknowledgement must follow verified room membership.
      await socket.join(roomFor(scope.projectId, scope.developerUserId))
      if (scope.expiresAt <= Date.now()) return next(new Error("Unauthorized"))

      socket.data.scope = scope
      return next()
    } catch {
      return next(new Error("Unauthorized"))
    }
  })

  io.on("connection", (socket) => {
    const scope: RecipientScope = socket.data.scope
    const expiration = setTimeout(() => socket.disconnect(true), Math.min(
      2_147_483_647, Math.max(0, scope.expiresAt - Date.now()),
    ))
    socket.once("disconnect", () => clearTimeout(expiration))
  })

  app.post(
    "/send-notification",
    (req, res, next) => {
      if (!publisherAuthorized(req.get("authorization"), publisherToken)) {
        res.status(401).json({ error: "Unauthorized" })
        return
      }
      const requestId = req.get("x-request-id")
      if (requestId && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
        res.once("finish", () => console.info({ operation: "notification-relay-publication", requestId, status: res.statusCode }))
      }
      next()
    },
    express.json({ limit: "200kb" }),
    async (req, res) => {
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
        res.status(400).json({ error: "Invalid publication" })
        return
      }

      try {
        const publication = { outboxId, attempt, projectId, notificationId, userIds, content, buttonText, buttonUrl, timestamp }
        if (!(await authorizePublication(publication))) {
          res.status(403).json({ error: "Publication not authorized" })
          return
        }
      } catch {
        res.status(503).json({ error: "Publication authorization unavailable" })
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
  )

  return { server, io }
}
