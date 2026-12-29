import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalAction, internalMutation } from "./_generated/server"

const publishDeadline = 5_000
const claimDuration = 30_000
const recoveryBatchSize = 100

export const claim = internalMutation({
  args: { outboxId: v.id("notificationOutbox") },
  handler: async (ctx, { outboxId }) => {
    const entry = await ctx.db.get(outboxId)
    const now = Date.now()
    if (entry?.nextAttemptAt === undefined || entry.nextAttemptAt > now) return null

    const notification = await ctx.db.get(entry.notificationId)
    if (!notification || entry.userIds === undefined) {
      await ctx.db.delete(outboxId)
      return null
    }

    const attempt = entry.attempts + 1
    await ctx.db.patch(outboxId, { attempts: attempt, nextAttemptAt: now + claimDuration })
    return {
      attempt,
      payload: {
        projectId: entry.projectId,
        notificationId: entry.notificationId,
        userIds: entry.userIds,
        content: notification.content,
        buttonText: notification.buttonText,
        buttonUrl: notification.buttonUrl,
      },
    }
  },
})

export const complete = internalMutation({
  args: { outboxId: v.id("notificationOutbox"), attempt: v.number(), published: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { outboxId, attempt, published }) => {
    const entry = await ctx.db.get(outboxId)
    if (entry?.nextAttemptAt === undefined || entry.attempts !== attempt) return null

    if (published) {
      await ctx.db.patch(outboxId, {
        publishedAt: Date.now(),
        nextAttemptAt: undefined,
        userIds: undefined,
      })
      return null
    }

    const retryDelay = Math.min(60_000, 1_000 * 2 ** Math.min(attempt - 1, 6))
    const nextAttemptAt = Date.now() + retryDelay
    await ctx.db.patch(outboxId, { nextAttemptAt })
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

    const relayUrl = process.env.SOCKET_SERVER_URL
    const publisherToken = process.env.SOCKET_PUBLISHER_TOKEN
    let published = false
    if (relayUrl && publisherToken) {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), publishDeadline)
      try {
        const response = await fetch(`${relayUrl.replace(/\/+$/, "")}/send-notification`, {
          method: "POST",
          redirect: "error",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${publisherToken}`,
          },
          body: JSON.stringify(claimed.payload),
        })
        published = response.ok
      } catch {
        // An uncertain relay outcome remains recoverable with the original notification ID.
      } finally {
        clearTimeout(timeout)
      }
    }

    await ctx.runMutation(internal.outbox.complete, { outboxId, attempt: claimed.attempt, published })
    return null
  },
})
