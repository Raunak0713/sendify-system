import express, { type ErrorRequestHandler, type NextFunction, type Request, type RequestHandler, type Response } from "express"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { randomUUID, timingSafeEqual } from "node:crypto"
import { Server, type Socket } from "socket.io"
import { readBrowserOrigins } from "./browser-origins"
import { createRelayMetrics } from "./metrics"
import { parsePublication, toNotificationEvent, type Publication } from "./publication"
import { createPublicationBudget, type PublicationBudgetOptions } from "./publication-budget"

export type { Publication } from "./publication"

export type RecipientScope = {
  projectId: string
  developerUserId: string
  expiresAt: number
}

const sessionRecheckMs = 30_000

// Live events one connection may have waiting for its network before the relay closes it.
export const MAX_PENDING_EVENTS = 64

type RoutingSummary = { offeredRecipientCount: number; offlineRecipientCount: number }

type RelayOptions = {
  publisherToken: string
  frontendOrigin?: string
  requireBrowserOrigin?: boolean
  resolveRecipient: (token: string) => Promise<RecipientScope | null>
  authorizePublication: (publication: Publication) => Promise<boolean>
  publicationBudget?: PublicationBudgetOptions
  serviceVersion?: string
  revision?: string
}

// Packets that Engine.IO holds while the transport is still writing earlier ones.
// It has no public counter, and its "drain" event fires before the network write ends.
function pendingEvents(socket: Socket) {
  return (socket.conn as unknown as { writeBuffer: unknown[] }).writeBuffer.length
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
  | "RELAY_OVERLOADED"

function publicationError(res: Response, status: number, code: PublicationErrorCode, error: string) {
  res.locals.errorCode = code
  const retryable = code === "RELAY_UNAVAILABLE" || code === "RELAY_OVERLOADED"
  res.status(status).json({ code, error, retryable, requestId: res.get("X-Request-Id") })
}

function publicationOverloaded(res: Response, status: 429 | 503, retryAfter: number) {
  res.set("Retry-After", String(retryAfter))
  publicationError(res, status, "RELAY_OVERLOADED", "Live routing capacity temporarily exhausted")
}

class PublicationInputError extends Error {
  constructor(readonly status: 400 | 413) {
    super("Invalid publication")
  }
}

// Express 4 forwards synchronous errors, so explicitly forward rejected publications.
function asyncPublication(handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res, next) => {
    void handler(req, res).catch((error: unknown) => {
      next(error instanceof PublicationInputError ? error : new Error("Publication handling failed"))
    })
  }
}

const handlePublicationError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  const requestId = res.get("X-Request-Id") ?? randomUUID()
  if (res.headersSent) {
    console.warn({ operation: "notification-relay-response-interrupted", serviceVersion: res.app.locals.serviceVersion, requestId })
    res.destroy()
    return
  }

  res.set("X-Request-Id", requestId)
  if (error instanceof PublicationInputError) {
    publicationError(res, error.status, "INVALID_PUBLICATION", error.message)
    return
  }

  console.warn({
    operation: "notification-relay-publication-failed",
    serviceVersion: res.app.locals.serviceVersion,
    requestId,
    code: "RELAY_UNAVAILABLE",
  })
  publicationError(res, 503, "RELAY_UNAVAILABLE", "Live routing unavailable")
}

export function createRelay({
  publisherToken, frontendOrigin, requireBrowserOrigin = false, resolveRecipient, authorizePublication, publicationBudget,
  serviceVersion = "unversioned", revision = "unknown",
}: RelayOptions) {
  if (!publisherToken) throw new Error("SOCKET_PUBLISHER_TOKEN is required")
  const browserOrigins = readBrowserOrigins(frontendOrigin, requireBrowserOrigin)
  const budget = createPublicationBudget(publicationBudget)
  const metrics = createRelayMetrics()

  // The worker can retry after fanout if it misses the relay response.
  const recentlyPublished = new Map<string, { expiresAt: number; routing: RoutingSummary }>()
  const replayWindow = 10 * 60_000
  const maxRecentPublications = 50_000

  const app = express()
  app.locals.serviceVersion = serviceVersion
  const server = createServer(app)
  let draining = false
  let activePublications = 0
  let publicationsDrained: (() => void) | undefined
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
  const subscriptionUnavailable = () => Object.assign(new Error("Subscription temporarily unavailable"), {
    data: { code: "SUBSCRIPTION_UNAVAILABLE" },
  })

  io.use(async (socket, next) => {
    if (draining) return next(subscriptionUnavailable())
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
      metrics.subscriptionUnavailable()
      return next(subscriptionUnavailable())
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
    metrics.connectionOpened()
    socket.once("disconnect", () => {
      metrics.connectionClosed()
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
        metrics.subscriptionUnavailable()
        // Stop live offers while authorization is unavailable. A reconnect must authorize again.
        socket.disconnect()
      }
    }

    scheduleRecheck(Date.now())
  })

  app.get("/livez", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ status: "live", version: serviceVersion, revision })
  })
  app.get("/readyz", (_req, res) => {
    const ready = server.listening && !draining
    res.status(ready ? 200 : 503).set("Cache-Control", "no-store").json({ status: ready ? "ready" : "draining" })
  })

  const parsePublicationBody = express.json({ limit: "200kb" })
  app.post(
    "/send-notification",
    (req: Request, res: Response, next: NextFunction) => {
      const startedAt = performance.now()
      const allowed = publisherAuthorized(req.get("authorization"), publisherToken)
      const incomingId = req.get("x-request-id")
      const requestId = allowed && incomingId && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(incomingId)
        ? incomingId : randomUUID()
      res.set("X-Request-Id", requestId)
      if (!allowed) {
        publicationError(res, 401, "PUBLISHER_UNAUTHORIZED", "Unauthorized")
        return
      }
      activePublications++
      res.once("close", () => {
        activePublications--
        if (activePublications === 0) publicationsDrained?.()
      })
      res.once("finish", () => {
        const routing: RoutingSummary | undefined = res.locals.routing
        const durationMs = performance.now() - startedAt
        metrics.publicationFinished(res.locals.errorCode ?? "processed", durationMs)
        console.info({
          operation: "notification-relay-publication",
          serviceVersion,
          requestId,
          status: res.statusCode,
          outcome: res.locals.errorCode ?? "processed",
          durationMs: Math.round(durationMs),
          ...(routing ? { routing } : {}),
          ...(res.locals.slowConnectionsClosed ? { slowConnectionsClosed: res.locals.slowConnectionsClosed } : {}),
        })
      })
      if (draining) {
        publicationError(res, 503, "RELAY_UNAVAILABLE", "Live routing unavailable")
        return
      }
      const retryAfter = budget.admitPublisher()
      if (retryAfter !== null) {
        publicationOverloaded(res, 429, retryAfter)
        return
      }
      next()
    },
    (req: Request, res: Response, next: NextFunction) => {
      const release = budget.readRequestBody()
      if (!release) {
        publicationOverloaded(res, 503, 1)
        return
      }
      parsePublicationBody(req, res, (error: unknown) => {
        release()
        if (typeof error === "object" && error !== null && "status" in error &&
            typeof error.status === "number" && error.status >= 400 && error.status < 500) {
          next(new PublicationInputError(error.status === 413 ? 413 : 400))
          return
        }
        next(error)
      })
    },
    asyncPublication(async (req, res) => {
      const publication = parsePublication(req.body)
      if (!publication) throw new PublicationInputError(400)

      const { projectId, notificationId, userIds } = publication
      const admission = budget.admitProject(projectId, userIds.length)
      if ("status" in admission) {
        publicationOverloaded(res, admission.status, admission.retryAfter)
        return
      }
      try {
        if (!(await authorizePublication(publication))) {
          publicationError(res, 403, "PUBLICATION_FORBIDDEN", "Publication not authorized")
          return
        }
      } finally {
        admission.release()
      }

      const now = Date.now()
      for (const [id, { expiresAt }] of recentlyPublished) {
        if (expiresAt > now) break
        recentlyPublished.delete(id)
      }
      const recent = recentlyPublished.get(notificationId)
      if (recent) {
        res.locals.routing = recent.routing
        res.status(200).json({ message: "Live routing processed", notificationId, routing: recent.routing })
        return
      }
      if (recentlyPublished.size >= maxRecentPublications) {
        const oldest = recentlyPublished.keys().next().value
        if (oldest !== undefined) recentlyPublished.delete(oldest)
      }
      const event = toNotificationEvent(publication)
      let offeredRecipientCount = 0
      let slowConnectionsClosed = 0
      for (const userId of userIds) {
        let offered = false
        const room = io.sockets.adapter.rooms.get(roomFor(projectId, userId))
        // Closing a connection removes it from the room, so iterate over a copy.
        for (const socketId of [...room ?? []]) {
          const socket = io.sockets.sockets.get(socketId)
          if (!socket || socket.data.scope.expiresAt <= now) continue
          if (pendingEvents(socket) >= MAX_PENDING_EVENTS) {
            // Discard the backlog. The client reconnects and reads what it missed from history.
            socket.conn.close(true)
            slowConnectionsClosed++
            continue
          }
          socket.emit("new-notification", event)
          offered = true
        }
        if (offered) offeredRecipientCount++
      }

      const routing = { offeredRecipientCount, offlineRecipientCount: userIds.length - offeredRecipientCount }
      recentlyPublished.set(notificationId, { expiresAt: now + replayWindow, routing })
      res.locals.routing = routing
      res.locals.slowConnectionsClosed = slowConnectionsClosed
      metrics.recipientsRouted(userIds.length, offeredRecipientCount, slowConnectionsClosed)
      res.status(200).json({ message: "Live routing processed", notificationId, routing })
    }),
  )
  app.use(handlePublicationError)

  let closing: Promise<void> | undefined
  function close() {
    closing ??= new Promise<void>((resolve, reject) => {
      metrics.stop()
      // Socket.IO's callback waits for the attached HTTP listener to close.
      io.close((error) => {
        if (error && (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") reject(error)
        else resolve()
      }).catch(reject)
    })
    return closing
  }

  // Refuse new work, give admitted publications a bounded window, then close the
  // sockets at the transport so clients reconnect with their usual backoff.
  async function drain(deadlineMs = 5_000) {
    draining = true
    if (activePublications > 0) {
      let deadline: ReturnType<typeof setTimeout> | undefined
      await new Promise<void>((resolve) => {
        publicationsDrained = resolve
        deadline = setTimeout(resolve, deadlineMs)
      })
      clearTimeout(deadline)
    }
    const closed = close()
    server.closeAllConnections()
    await closed
  }

  return { server, io, close, drain, reportMetrics: metrics.report }
}
