import express, { type ErrorRequestHandler, type NextFunction, type Request, type RequestHandler, type Response } from "express"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { randomUUID, timingSafeEqual } from "node:crypto"
import { Server, type Socket } from "socket.io"
import { readBrowserOrigins } from "./browser-origins"
import { createActiveWork } from "./active-work"
import { createRelayMetrics } from "./metrics"
import type { Offer, OfferedRecipients, RelayPeers } from "./peers"
import { parsePublication, toNotificationEvent, type Publication } from "./publication"
import { createPublicationBudget, type PublicationBudgetOptions } from "./publication-budget"
import { watchSession } from "./session"

export type { Publication } from "./publication"

export type RecipientScope = {
  projectId: string
  developerUserId: string
  expiresAt: number
}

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
  /** Connects this process to other relay processes. Omit it to run one. */
  peers?: RelayPeers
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
  serviceVersion = "unversioned", revision = "unknown", peers,
}: RelayOptions) {
  if (!publisherToken) throw new Error("SOCKET_PUBLISHER_TOKEN is required")
  const browserOrigins = readBrowserOrigins(frontendOrigin, requireBrowserOrigin)
  const budget = createPublicationBudget(publicationBudget)
  const metrics = createRelayMetrics()

  // The worker can retry after fanout if it misses the relay response or a process didn't answer.
  const recentlyPublished = new Map<string, { expiresAt: number; offered: OfferedRecipients; reported: boolean }>()
  const replayWindow = 10 * 60_000
  const maxRecentPublications = 50_000

  const app = express()
  app.locals.serviceVersion = serviceVersion
  const server = createServer(app)
  let draining = false
  const publications = createActiveWork()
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
    const { recipientSession } = socket.handshake.auth
    const stopWatching = watchSession({
      scope: socket.data.scope,
      resolve: () => resolveRecipient(recipientSession),
      onEnded() {
        socket.emit("recipient-session-expired")
        socket.disconnect()
      },
      onUnavailable() {
        metrics.subscriptionUnavailable()
        // Stop live offers while authorization is unavailable. A reconnect must authorize again.
        socket.disconnect()
      },
    })
    metrics.connectionOpened()
    socket.once("disconnect", () => {
      metrics.connectionClosed()
      stopWatching()
    })
  })

  app.get("/livez", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ status: "live", version: serviceVersion, revision })
  })
  app.get("/readyz", (_req, res) => {
    const ready = server.listening && !draining
    res.status(ready ? 200 : 503).set("Cache-Control", "no-store").json({ status: ready ? "ready" : "draining" })
  })

  /** Offers the event to recipients connected to this process, once for each notification. */
  function offerHere({ projectId, notificationId, userIds, event }: Offer) {
    const now = Date.now()
    for (const [id, { expiresAt }] of recentlyPublished) {
      if (expiresAt > now) break
      recentlyPublished.delete(id)
    }
    const recent = recentlyPublished.get(notificationId)
    if (recent) return { offered: recent.offered, slowConnectionsClosed: 0, entry: recent }
    if (recentlyPublished.size >= maxRecentPublications) {
      const oldest = recentlyPublished.keys().next().value
      if (oldest !== undefined) recentlyPublished.delete(oldest)
    }

    const offered: OfferedRecipients = []
    let slowConnectionsClosed = 0
    for (const [index, userId] of userIds.entries()) {
      let offeredToUser = false
      const room = io.sockets.adapter.rooms.get(roomFor(projectId, userId))
      // Closing a connection removes it from the room, so iterate over a copy.
      for (const socketId of [...room ?? []]) {
        const socket = io.sockets.sockets.get(socketId)
        if (!socket || socket.data.scope.expiresAt <= now) continue
        if (pendingEvents(socket) >= MAX_PENDING_EVENTS) {
          // Discard the backlog. The client reconnects and reads what it missed from history.
          socket.conn.close(true)
          slowConnectionsClosed++
          metrics.slowConnectionClosed()
          continue
        }
        socket.emit("new-notification", event)
        offeredToUser = true
      }
      if (offeredToUser) offered.push(index)
    }
    const entry = { expiresAt: now + replayWindow, offered, reported: false }
    recentlyPublished.set(notificationId, entry)
    return { offered, slowConnectionsClosed, entry }
  }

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
      publications.started()
      res.once("close", () => publications.finished())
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

      const offer = { projectId, notificationId, userIds, event: toNotificationEvent(publication) }
      // Recipients on this process get the event even when the other processes can't be reached.
      // That error is retryable, and no process offers the same notification twice.
      const here = offerHere(offer)
      const elsewhere = peers ? await peers.offer(offer) : []

      // A recipient can be connected to several processes.
      const offeredRecipientCount = new Set([...here.offered, ...elsewhere]).size
      const routing: RoutingSummary = { offeredRecipientCount, offlineRecipientCount: userIds.length - offeredRecipientCount }
      if (!here.entry.reported) {
        here.entry.reported = true
        metrics.recipientsRouted(userIds.length, offeredRecipientCount)
      }
      res.locals.routing = routing
      res.locals.slowConnectionsClosed = here.slowConnectionsClosed
      res.status(200).json({ message: "Live routing processed", notificationId, routing })
    }),
  )
  app.use(handlePublicationError)

  let closing: Promise<void> | undefined
  function close() {
    closing ??= closeServer().finally(() => peers?.close())
    return closing
  }

  function closeServer() {
    return new Promise<void>((resolve, reject) => {
      metrics.stop()
      // Socket.IO's callback waits for the attached HTTP listener to close.
      io.close((error) => {
        if (error && (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") reject(error)
        else resolve()
      }).catch(reject)
    })
  }

  // Refuse new work, give admitted publications a bounded window, then close the
  // sockets at the transport so clients reconnect with their usual backoff.
  async function drain(deadlineMs = 5_000) {
    draining = true
    await publications.idle(deadlineMs)
    const closed = close()
    server.closeAllConnections()
    await closed
  }

  /** Call before listening, so that no publication misses the other processes. */
  async function joinPeers() {
    await peers?.start({
      offerHere: (offer) => offerHere(offer).offered,
      // These recipients may have missed notifications. A closed transport makes each client
      // reconnect after its usual random delay and read history.
      onRejoined() {
        for (const socket of [...io.sockets.sockets.values()]) socket.conn.close()
      },
    })
  }

  return { server, io, joinPeers, close, drain, reportMetrics: metrics.report }
}
