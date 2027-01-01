import { v, type Infer } from "convex/values"
import { logger } from "../lib/logger"
import { readRelayError, readRelayRetryAfter, relayErrorCode } from "../lib/relay-publication"
import { readServiceOrigin } from "../lib/service-origin"
import { isNotificationRequestId, notificationMetric } from "../lib/notification-telemetry"
import { internal } from "./_generated/api"
import { action, internalAction, internalMutation, internalQuery } from "./_generated/server"
import { hashProjectSendKey, matchesKeyDigest } from "./projectSendKey"

const publishDeadline = 5_000
const claimDuration = 30_000
const maxAttempts = 5
const recoveryBatchSize = 100

const relayFailure = v.object({
  reason: v.union(
    v.literal("relay_not_configured"),
    v.literal("relay_timeout"),
    v.literal("relay_unreachable"),
    v.literal("relay_response"),
  ),
  status: v.optional(v.number()),
  code: v.optional(relayErrorCode),
})

const releaseDelivery = {
  nextAttemptAt: undefined,
  claimExpiresAt: undefined,
  userIds: undefined,
}

function canRetry(failure: Infer<typeof relayFailure>) {
  if (failure.reason === "relay_timeout" || failure.reason === "relay_unreachable") return true
  if (failure.reason !== "relay_response") return false
  const status = failure.status ?? 0
  return status === 408 || status === 429 || (status >= 500 && status < 600)
}

const routingSummary = v.object({
  offeredRecipientCount: v.number(),
  offlineRecipientCount: v.number(),
})

function readRoutingSummary(value: unknown, notificationId: string, recipientCount: number) {
  if (typeof value !== "object" || value === null || !("notificationId" in value) ||
      value.notificationId !== notificationId || !("routing" in value)) return
  const routing = value.routing
  if (typeof routing !== "object" || routing === null ||
      !("offeredRecipientCount" in routing) || !("offlineRecipientCount" in routing)) return
  const { offeredRecipientCount, offlineRecipientCount } = routing
  if (typeof offeredRecipientCount !== "number" || typeof offlineRecipientCount !== "number" ||
      !Number.isSafeInteger(offeredRecipientCount) || !Number.isSafeInteger(offlineRecipientCount) ||
      offeredRecipientCount < 0 || offlineRecipientCount < 0 ||
      offeredRecipientCount + offlineRecipientCount !== recipientCount) return
  return { offeredRecipientCount, offlineRecipientCount }
}

// Run through authenticated Convex operator access. The projection exposes operational fields only.
export const lookupDispatchReference = internalQuery({
  args: { reference: v.string() },
  returns: v.union(v.null(), v.object({
    reference: v.string(),
    acceptedAt: v.number(),
    attempts: v.number(),
    outcome: v.union(v.literal("queued"), v.literal("unavailable"), v.literal("processed")),
    routing: v.optional(routingSummary),
    relayStatus: v.optional(v.number()),
    relayCode: v.optional(relayErrorCode),
  })),
  handler: async (ctx, { reference }) => {
    if (!isNotificationRequestId(reference)) return null
    const matches = await ctx.db.query("notificationOutbox")
      .withIndex("by_acceptance_reference", (q) => q.eq("acceptanceRequestId", reference))
      .take(2)
    const [entry] = matches
    if (!entry || matches.length !== 1) return null

    const outcome = entry.failure ? "unavailable" as const
      : entry.publishedAt === undefined ? "queued" as const : "processed" as const
    return {
      reference,
      acceptedAt: entry._creationTime,
      attempts: entry.attempts,
      outcome,
      routing: entry.routing,
      relayStatus: entry.failure?.status,
      relayCode: entry.failure?.code,
    }
  },
})

const publicationArgs = v.object({
  outboxId: v.string(),
  attempt: v.number(),
  projectId: v.string(),
  notificationId: v.string(),
  userIds: v.array(v.string()),
  content: v.string(),
  timestamp: v.optional(v.number()),
  buttonText: v.optional(v.string()),
  buttonUrl: v.optional(v.string()),
})

export const authorizePublication = action({
  args: { publisherToken: v.string(), publication: publicationArgs },
  returns: v.boolean(),
  handler: async (ctx, { publisherToken, publication }): Promise<boolean> => {
    const expected = process.env.SOCKET_PUBLISHER_TOKEN
    if (!expected || !(await matchesKeyDigest(await hashProjectSendKey(expected), publisherToken))) return false

    return ctx.runQuery(internal.outbox.isClaimedPublication, { publication, now: Date.now() })
  },
})

export const isClaimedPublication = internalQuery({
  args: { publication: publicationArgs, now: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { publication, now }) => {
    const outboxId = ctx.db.normalizeId("notificationOutbox", publication.outboxId)
    const entry = outboxId ? await ctx.db.get(outboxId) : null
    if (!entry || entry.attempts !== publication.attempt || entry.publishedAt !== undefined || entry.failure !== undefined ||
        entry.claimExpiresAt === undefined || entry.claimExpiresAt <= now ||
        entry.projectId !== publication.projectId || entry.notificationId !== publication.notificationId ||
        !entry.userIds) return false

    // Older outbox rows can contain repeated recipients. Compare their unique
    // destinations in first-seen order so the relay and worker agree on fanout.
    const expectedRecipients = [...new Set(entry.userIds)]
    const submittedRecipients = [...new Set(publication.userIds)]
    if (expectedRecipients.length !== submittedRecipients.length ||
        !expectedRecipients.every((userId, index) => userId === submittedRecipients[index])) return false

    const project = await ctx.db.get(entry.projectId)
    if (!project || project.deletingAt !== undefined) return false

    const notification = await ctx.db.get(entry.notificationId)
    return notification !== null && notification.projectId === publication.projectId &&
      (publication.timestamp === undefined || publication.timestamp === notification._creationTime) &&
      notification.content === publication.content && notification.buttonText === publication.buttonText &&
      notification.buttonUrl === publication.buttonUrl
  },
})

export const claim = internalMutation({
  args: { outboxId: v.id("notificationOutbox") },
  handler: async (ctx, { outboxId }) => {
    const entry = await ctx.db.get(outboxId)
    const now = Date.now()
    if (entry?.nextAttemptAt === undefined || entry.nextAttemptAt > now ||
        (entry.claimExpiresAt !== undefined && entry.claimExpiresAt > now)) return null

    const project = await ctx.db.get(entry.projectId)
    if (!project || project.deletingAt !== undefined) {
      await ctx.db.patch(outboxId, { ...releaseDelivery, failure: { at: now, reason: "notification_unavailable" } })
      return null
    }

    if (entry.attempts >= maxAttempts) {
      await ctx.db.patch(outboxId, { ...releaseDelivery, failure: { at: now, reason: "lease_expired" } })
      return null
    }

    const notification = await ctx.db.get(entry.notificationId)
    if (!notification || entry.userIds === undefined) {
      await ctx.db.patch(outboxId, { ...releaseDelivery, failure: { at: now, reason: "notification_unavailable" } })
      return null
    }

    const attempt = entry.attempts + 1
    const claimExpiresAt = now + claimDuration
    await ctx.db.patch(outboxId, { attempts: attempt, nextAttemptAt: claimExpiresAt, claimExpiresAt })
    return {
      attempt,
      queueLagMs: now - entry.nextAttemptAt,
      acceptanceRequestId: entry.acceptanceRequestId,
      payload: {
        projectId: entry.projectId,
        notificationId: entry.notificationId,
        timestamp: notification._creationTime,
        userIds: [...new Set(entry.userIds)],
        content: notification.content,
        buttonText: notification.buttonText,
        buttonUrl: notification.buttonUrl,
      },
    }
  },
})

export const complete = internalMutation({
  args: {
    outboxId: v.id("notificationOutbox"),
    attempt: v.number(),
    published: v.boolean(),
    failure: v.optional(relayFailure),
    relayRetryAfterMs: v.optional(v.number()),
    routing: v.optional(routingSummary),
  },
  returns: v.null(),
  handler: async (ctx, { outboxId, attempt, published, failure, relayRetryAfterMs, routing }) => {
    const entry = await ctx.db.get(outboxId)
    const now = Date.now()
    if (entry?.claimExpiresAt === undefined || entry.claimExpiresAt <= now || entry.attempts !== attempt) return null
    const project = await ctx.db.get(entry.projectId)
    if (!project || project.deletingAt !== undefined) {
      await ctx.db.patch(outboxId, { ...releaseDelivery, failure: { at: now, reason: "notification_unavailable" } })
      return null
    }


    if (published) {
      await ctx.db.patch(outboxId, { ...releaseDelivery, publishedAt: now, routing })
      return null
    }

    const disposition = failure ?? { reason: "relay_unreachable" as const }
    if (attempt >= maxAttempts || !canRetry(disposition)) {
      await ctx.db.patch(outboxId, { ...releaseDelivery, failure: { at: now, ...disposition } })
      return null
    }

    const backoff = 1_000 * 2 ** (attempt - 1)
    const retryDelay = Math.max(backoff, relayRetryAfterMs ?? 0) + Math.floor(Math.random() * backoff)
    const nextAttemptAt = now + retryDelay
    await ctx.db.patch(outboxId, { nextAttemptAt, claimExpiresAt: undefined })
    await ctx.scheduler.runAt(nextAttemptAt, internal.outbox.dispatch, { outboxId })
    return null
  },
})

export const recoverPending = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const ready = await ctx.db.query("notificationOutbox")
      .withIndex("by_next_attempt", (q) => q.gte("nextAttemptAt", 0).lte("nextAttemptAt", Date.now()))
      .take(recoveryBatchSize)
    for (const entry of ready) {
      await ctx.scheduler.runAfter(0, internal.outbox.dispatch, { outboxId: entry._id })
    }
    return null
  },
})

export const dispatch = internalAction({
  args: { outboxId: v.id("notificationOutbox") },
  returns: v.null(),
  handler: async (ctx, { outboxId }): Promise<null> => {
    const claimed = await ctx.runMutation(internal.outbox.claim, { outboxId })
    if (!claimed) return null

    const relayUrl = readServiceOrigin(process.env.SOCKET_SERVER_URL)
    const publisherToken = process.env.SOCKET_PUBLISHER_TOKEN
    const attempt = claimed.attempt
    const requestId = isNotificationRequestId(claimed.acceptanceRequestId) ? claimed.acceptanceRequestId : undefined
    const trace = requestId ? { requestId } : {}
    logger.info({
      operation: "notification-queue-claim", ...trace, attempt,
      metric: notificationMetric("notification_queue_lag", claimed.queueLagMs, "claimed"),
    })

    if (!relayUrl || !publisherToken) {
      logger.info({
        operation: "notification-dispatch", ...trace, attempt,
        metric: notificationMetric("notification_dispatch_latency", 0, "relay_not_configured"),
      })
      return ctx.runMutation(internal.outbox.complete, {
        outboxId, attempt, published: false, failure: { reason: "relay_not_configured" },
      })
    }

    const startedAt = Date.now()
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), publishDeadline)
    let failure: Infer<typeof relayFailure> | undefined
    let relayRetryAfterMs: number | undefined
    let routing: Infer<typeof routingSummary> | undefined
    try {
      const response = await fetch(`${relayUrl}/send-notification`, {
        method: "POST",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${publisherToken}`,
          ...(requestId ? { "X-Request-Id": requestId } : {}),
        },
        body: JSON.stringify({ schemaVersion: 1, ...claimed.payload, outboxId, attempt }),
      })
      if (!response.ok) failure = { reason: "relay_response", status: response.status }
      if (response.headers.get("Content-Type")?.includes("application/json")) {
        const receipt: unknown = await response.json().catch((error: unknown) => {
          if (!failure && controller.signal.aborted) throw error
          return null
        })
        if (failure) {
          failure.code = readRelayError(receipt, response.status)
          if (failure.code === "RELAY_OVERLOADED") {
            relayRetryAfterMs = readRelayRetryAfter(response.headers.get("Retry-After"))
          }
        } else {
          routing = readRoutingSummary(receipt, claimed.payload.notificationId, claimed.payload.userIds.length)
        }
      }
    } catch {
      failure = { reason: controller.signal.aborted ? "relay_timeout" : "relay_unreachable" }
    } finally {
      clearTimeout(timeout)
    }

    logger.info({
      operation: "notification-dispatch", ...trace, attempt,
      metric: notificationMetric("notification_dispatch_latency", Date.now() - startedAt, failure?.reason ?? "published"),
      ...(failure?.status !== undefined ? { status: failure.status } : {}),
      ...(failure?.code ? { code: failure.code } : {}),
    })
    await ctx.runMutation(internal.outbox.complete, {
      outboxId, attempt, published: failure === undefined, failure, relayRetryAfterMs, routing,
    })
    return null
  },
})
