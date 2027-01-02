import { paginationOptsValidator, type PaginationOptions } from "convex/server"
import { v } from "convex/values"
import { action, internalMutation, internalQuery, mutation, query, type QueryCtx } from "./_generated/server"
import { type Doc, type Id } from "./_generated/dataModel"
import { internal } from "./_generated/api"
import { hashProjectSendKey, matchesProjectSendKey } from "./projectSendKey"
import { retryConflicts } from "./retryConflicts"
import { getRecipientSession } from "./recipientSession"
import { getOwnedProject } from "./ownerIdentity"
import { getScopedRecipientNotificationPage, hasScopedNotificationLink, isRecipientLinkInProject, recipientMembers } from "./recipientScope"
import { MAX_SEND_RECIPIENTS, sendIdempotencyKeySchema, sendNotificationsApiSchema } from "../lib/validations"
import { getNotificationBalance } from "../lib/notification-balance"
import { RATE_LIMITS } from "../lib/constants"

import { consumeBudget, enforceBudget } from "./requestLimits"
import { notificationFields } from "./notificationFields"
import { isNotificationRequestId } from "../lib/notification-telemetry"
import { relayErrorCode } from "../lib/relay-publication"
import { HISTORY_PAGE_SIZE } from "../lib/history-pagination"

const liveDispatch = v.union(
  v.object({ status: v.literal("pending") }),
  v.object({ status: v.literal("unavailable"), code: v.optional(relayErrorCode) }),
  v.object({
    status: v.literal("processed"),
    offeredRecipientCount: v.optional(v.number()),
    offlineRecipientCount: v.optional(v.number()),
  }),
)

const projectHistoryRow = v.object({
  ...notificationFields.fields,
  acceptedRecipientCount: v.optional(v.number()),
  recipientCount: v.optional(v.number()),
  liveDispatch: v.optional(liveDispatch),
  supportReference: v.optional(v.string()),
})

type ProjectHistoryDates = { from?: number; before?: number }

function toProjectHistoryRow(notification: Doc<"notifications">): typeof projectHistoryRow.type {
  // Current inbox links cannot establish a legacy notification's original audience.
  const { acceptedRecipientCount } = notification
  if (acceptedRecipientCount === undefined) return notification
  return { ...notification, recipientCount: acceptedRecipientCount }
}

async function toProjectHistoryRowWithDispatch(ctx: QueryCtx, notification: Doc<"notifications">) {
  const row = toProjectHistoryRow(notification)
  const dispatch = await ctx.db.query("notificationOutbox")
    .withIndex("by_notification", (q) => q.eq("notificationId", notification._id))
    .first()
  if (!dispatch || dispatch.projectId !== notification.projectId) return row
  const supportReference = isNotificationRequestId(dispatch.acceptanceRequestId) ? dispatch.acceptanceRequestId : undefined
  const history = { ...row, supportReference }
  if (dispatch.failure) return { ...history, liveDispatch: { status: "unavailable" as const, code: dispatch.failure.code } }
  if (dispatch.publishedAt === undefined) return { ...history, liveDispatch: { status: "pending" as const } }
  return { ...history, liveDispatch: { status: "processed" as const, ...dispatch.routing } }
}

async function readProjectHistory(
  ctx: QueryCtx, projectId: Id<"projects">, paginationOpts: PaginationOptions,
  { from, before }: ProjectHistoryDates = {},
) {
  if (!(await getOwnedProject(ctx, projectId))) return { page: [], continueCursor: "", isDone: true }

  return ctx.db.query("notifications")
    .withIndex("by_project", (q) => {
      const project = q.eq("projectId", projectId)
      const lowerBound = from === undefined ? project : project.gte("_creationTime", from)
      return before === undefined ? lowerBound : lowerBound.lt("_creationTime", before)
    })
    .order("desc")
    .paginate({
      ...paginationOpts,
      numItems: Number.isFinite(paginationOpts.numItems)
        ? Math.max(1, Math.min(HISTORY_PAGE_SIZE, Math.floor(paginationOpts.numItems)))
        : HISTORY_PAGE_SIZE,
    })
}

const projectHistoryDateArgs = {
  from: v.optional(v.number()),
  before: v.optional(v.number()),
}

export const getNotificationPageByProject = query({
  args: { projectId: v.id("projects"), paginationOpts: paginationOptsValidator, ...projectHistoryDateArgs },
  returns: v.object({
    page: v.array(projectHistoryRow),
    continueCursor: v.string(),
    isDone: v.boolean(),
    splitCursor: v.optional(v.union(v.string(), v.null())),
    pageStatus: v.optional(v.union(v.literal("SplitRecommended"), v.literal("SplitRequired"), v.null())),
  }),
  handler: async (ctx, { projectId, paginationOpts, from, before }) => {
    const results = await readProjectHistory(ctx, projectId, paginationOpts, { from, before })
    const page = await Promise.all(results.page.map((notification) => toProjectHistoryRowWithDispatch(ctx, notification)))
    return { ...results, page }
  },
})

export const getNotificationByProjectReference = query({
  args: { projectId: v.id("projects"), reference: v.string(), ...projectHistoryDateArgs },
  returns: v.union(projectHistoryRow, v.null()),
  handler: async (ctx, { projectId, reference, from, before }) => {
    if (!(await getOwnedProject(ctx, projectId)) || reference.length > 128) return null

    const notificationId = ctx.db.normalizeId("notifications", reference)
    const notification = notificationId ? await ctx.db.get(notificationId) : null
    if (!notification || notification.projectId !== projectId) return null
    if (from !== undefined && notification._creationTime < from) return null
    if (before !== undefined && notification._creationTime >= before) return null

    return toProjectHistoryRowWithDispatch(ctx, notification)
  },
})

// The original array query retains the legacy recipientCount contract. The
// dashboard page and reference queries only report persisted acceptance counts.
export const getNotificationsByProject = query({
  args: { projectId: v.id("projects") },
  returns: v.array(projectHistoryRow),
  handler: async (ctx, { projectId }) => {
    const { page } = await readProjectHistory(ctx, projectId, { cursor: null, numItems: HISTORY_PAGE_SIZE })
    return Promise.all(page.map(async (notification) => {
      if (notification.acceptedRecipientCount !== undefined) return toProjectHistoryRow(notification)

      const links = await ctx.db.query("notificationMembers")
        .withIndex("by_notification", (q) => q.eq("notificationId", notification._id))
        .take(MAX_SEND_RECIPIENTS + 1)
      if (links.length > MAX_SEND_RECIPIENTS) return notification

      const associations = await Promise.all(links.map(async (link) => {
        const member = await ctx.db.get(link.memberId)
        return isRecipientLinkInProject(link, notification, member, projectId) ? member?.developerUserId : undefined
      }))
      return { ...notification, recipientCount: new Set(associations.filter((id) => id !== undefined)).size }
    }))
  },
})

const relayRecipientScope = v.union(v.null(), v.object({
  projectId: v.id("projects"),
  developerUserId: v.string(),
  expiresAt: v.number(),
}))

export const resolveRelayRecipientSession = action({
  args: { recipientSessionToken: v.string() },
  returns: relayRecipientScope,
  handler: async (ctx, { recipientSessionToken }): Promise<{
    projectId: Id<"projects">
    developerUserId: string
    expiresAt: number
  } | null> => ctx.runQuery(internal.notification.getRelayRecipientScope, {
    recipientSessionToken,
    now: Date.now(),
  }),
})

export const getRelayRecipientScope = internalQuery({
  args: { recipientSessionToken: v.string(), now: v.number() },
  returns: relayRecipientScope,
  handler: async (ctx, { recipientSessionToken, now }) => {
    const session = await getRecipientSession(ctx, recipientSessionToken, now)
    if (!session) return null
    const { projectId, developerUserId, expiresAt } = session
    return { projectId, developerUserId, expiresAt }
  },
})

export const getPlaygroundNotifications = query({
  args: { projectId: v.id("projects"), developerUserId: v.string(), acceptedId: v.optional(v.string()) },
  returns: v.array(v.object({ _id: v.id("notifications"), content: v.string() })),
  handler: async (ctx, { projectId, developerUserId, acceptedId }) => {
    if (!await getOwnedProject(ctx, projectId)) return []

    const { page } = await getScopedRecipientNotificationPage(ctx, projectId, developerUserId, null, 10)
    const pendingId = acceptedId ? ctx.db.normalizeId("notifications", acceptedId) : null
    if (pendingId && !page.some((notification) => notification._id === pendingId)) {
      const notification = await ctx.db.get(pendingId)
      if (notification && await hasScopedNotificationLink(ctx, projectId, developerUserId, notification)) {
        page.unshift(notification)
      }
    }
    return page.slice(0, 10).map(({ _id, content }) => ({ _id, content }))
  },
})

const acceptedSend = v.object({
  projectId: v.id("projects"),
  notificationId: v.id("notifications"),
  acceptanceRequestId: v.optional(v.string()),
})

const sendFailure = v.union(v.object({
  error: v.union(
    v.literal("UNAUTHORIZED"),
    v.literal("INVALID_SEND"),
    v.literal("SEND_LIMIT"),
    v.literal("IDEMPOTENCY_CONFLICT"),
  ),
}), v.object({
  error: v.literal("RATE_LIMIT"),
  retryAfterSeconds: v.number(),
}))

type SendFailure = typeof sendFailure.type

export const sendNotifications = action({
  args: {
    userIds: v.array(v.string()),
    content: v.string(),
    buttonText: v.optional(v.string()),
    buttonUrl: v.optional(v.string()),
    projectId: v.string(),
    apiKey: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    requestId: v.optional(v.string()),
  },
  returns: v.union(sendFailure, v.object({
    ...acceptedSend.fields,
    delivery: v.literal("queued"),
  })),
  handler: async (ctx, { apiKey, idempotencyKey, requestId, ...request }): Promise<SendFailure | {
    notificationId: Id<"notifications">
    projectId: Id<"projects">
    acceptanceRequestId?: string
    delivery: "queued"
  }> => {
    const parsed = sendNotificationsApiSchema.safeParse(request)
    if (!parsed.success ||
        (apiKey !== undefined && (!apiKey || apiKey.length > 256)) ||
        (idempotencyKey !== undefined && !sendIdempotencyKeySchema.safeParse(idempotencyKey).success)) {
      return { error: "INVALID_SEND" }
    }

    const subject = apiKey === undefined ? (await ctx.auth.getUserIdentity())?.subject : undefined
    if (subject === undefined && apiKey === undefined) return { error: "UNAUTHORIZED" }

    const { userIds, projectId, content, buttonText, buttonUrl } = parsed.data
    const send = {
      projectId, members: userIds, content, buttonText, buttonUrl, apiKey, subject, idempotencyKey,
      requestId: isNotificationRequestId(requestId) ? requestId : crypto.randomUUID(),
    }
    // Every send of one owner charges the same record, so sends that start together can conflict.
    const accepted = await retryConflicts(() => ctx.runMutation(internal.notification.createNotifications, send))
    return "error" in accepted ? accepted : { ...accepted, delivery: "queued" }
  },
})

export const createNotifications = internalMutation({
  args: {
    members: v.array(v.string()),
    content: v.string(),
    buttonText: v.optional(v.string()),
    buttonUrl: v.optional(v.string()),
    projectId: v.string(),
    apiKey: v.optional(v.string()),
    subject: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    requestId: v.optional(v.string()),
  },
  returns: v.union(sendFailure, acceptedSend),
  handler: async (ctx, args): Promise<SendFailure | typeof acceptedSend.type> => {
    const parsed = sendNotificationsApiSchema.safeParse({
      projectId: args.projectId,
      userIds: args.members,
      content: args.content,
      buttonText: args.buttonText,
      buttonUrl: args.buttonUrl,
    })
    if (!parsed.success ||
        (args.apiKey !== undefined && (!args.apiKey || args.apiKey.length > 256)) ||
        (args.idempotencyKey !== undefined && !sendIdempotencyKeySchema.safeParse(args.idempotencyKey).success)) {
      return { error: "INVALID_SEND" }
    }

    const { userIds: requestedUserIds, content, buttonText, buttonUrl } = parsed.data
    // External IDs are opaque within a project. Preserve spelling and whitespace.
    const userIds = [...new Set(requestedUserIds)]
    const projectId = ctx.db.normalizeId("projects", parsed.data.projectId)
    const project = projectId ? await ctx.db.get(projectId) : null
    if (!project || project.deletingAt !== undefined) return { error: "UNAUTHORIZED" }

    const owner = await ctx.db.get(project.ownerId)
    if (!owner) return { error: "UNAUTHORIZED" }

    const authorized = args.apiKey === undefined
      ? args.subject === owner.clerkId
      : await matchesProjectSendKey(project, args.apiKey)
    if (!authorized) return { error: "UNAUTHORIZED" }

    let requestDigest: string | undefined
    if (args.idempotencyKey !== undefined) {
      const digestFor = async (recipients: string[]) => {
        const intent = JSON.stringify([project._id, recipients, content, buttonText, buttonUrl])
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(intent))
        return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
      }
      requestDigest = await digestFor(userIds)

      const previous = await ctx.db.query("notificationOutbox")
        .withIndex("by_project_and_intent", (q) =>
          q.eq("projectId", project._id).eq("idempotencyKey", args.idempotencyKey),
        )
        .unique()
      if (previous) {
        if (
          previous.requestDigest !== requestDigest &&
          // Previously accepted duplicate sends used the original list in their digest.
          (requestedUserIds.length === userIds.length || previous.requestDigest !== await digestFor(requestedUserIds))
        ) return { error: "IDEMPOTENCY_CONFLICT" }
        return {
          projectId: project._id, notificationId: previous.notificationId,
          acceptanceRequestId: previous.acceptanceRequestId,
        }
      }
    }

    const principal = args.apiKey === undefined ? owner : project
    const now = Date.now()
    const { max, windowMs } = RATE_LIMITS.SEND_NOTIFICATIONS
    const previousBudget = principal.notificationSendBudget
    const activeBudget = previousBudget && previousBudget.resetAt > now ? previousBudget : undefined
    if (activeBudget && activeBudget.count >= max) {
      return { error: "RATE_LIMIT", retryAfterSeconds: Math.ceil((activeBudget.resetAt - now) / 1_000) }
    }

    // Preserve the owner-wide send ceiling and scope tenant admission to the verified caller and project.
    const projectRetryAfter = await consumeBudget(ctx, "SEND_NOTIFICATIONS", principal._id, project._id)
    if (projectRetryAfter !== null) return { error: "RATE_LIMIT", retryAfterSeconds: projectRetryAfter }

    await ctx.db.patch(principal._id, {
      notificationSendBudget: {
        count: (activeBudget?.count ?? 0) + 1,
        resetAt: activeBudget?.resetAt ?? now + windowMs,
      },
    })

    const { charged, remaining } = getNotificationBalance(owner)
    const notificationsToSend = userIds.length

    if (notificationsToSend > remaining) {
      return { error: "SEND_LIMIT" }
    }

    if (args.apiKey !== undefined && project.APIKEY !== undefined) {
      await ctx.db.patch(project._id, {
        APIKEY: undefined,
        sendKeyHash: project.sendKeyHash ?? await hashProjectSendKey(args.apiKey),
      })
    }

    const memberIds: Id<"members">[] = []
    for (const devUserId of userIds) {
      const member = await recipientMembers(ctx, project._id, devUserId).first()

      if (!member) {
        const newMemberId = await ctx.db.insert("members", {
          developerUserId: devUserId,
          projectId: project._id,
          lastNotificationAt: now,
        })
        memberIds.push(newMemberId)
      } else {
        await ctx.db.patch(member._id, { lastNotificationAt: now })
        memberIds.push(member._id)
      }
    }

    const notificationId = await ctx.db.insert("notifications", {
      projectId: project._id,
      acceptedRecipientCount: notificationsToSend,
      content,
      buttonText,
      buttonUrl,
    })

    for (const memberId of memberIds) {
      await ctx.db.insert("notificationMembers", {
        notificationId,
        memberId,
        projectId: project._id,
      })
    }

    const totalSent = charged + notificationsToSend
    const { freeCreditsRemaining } = getNotificationBalance({ ...owner, notificationSent: totalSent })
    await ctx.db.insert("notificationDebits", {
      ownerId: owner._id,
      chargedBefore: charged,
      notifications: notificationsToSend,
    })
    await ctx.db.patch(owner._id, {
      notificationSent: totalSent,
      remainingCredits: freeCreditsRemaining,
    })

    const outboxId = await ctx.db.insert("notificationOutbox", {
      projectId: project._id,
      notificationId,
      userIds,
      idempotencyKey: args.idempotencyKey,
      requestDigest,
      acceptanceRequestId: args.requestId,
      attempts: 0,
      nextAttemptAt: Date.now(),
    })
    await ctx.scheduler.runAfter(0, internal.outbox.dispatch, { outboxId })

    return { projectId: project._id, notificationId, acceptanceRequestId: args.requestId }
  },
})

export const deleteNotificationForMember = mutation({
  args: {
    notificationId: v.id("notifications"),
    recipientSessionToken: v.string(),
  },
  returns: v.union(v.literal("dismissed"), v.literal("unauthorized")),
  handler: async (ctx, args) => {
    const recipient = await getRecipientSession(ctx, args.recipientSessionToken)
    if (!recipient) return "unauthorized"
    enforceBudget(await consumeBudget(ctx, "DELETE_NOTIFICATIONS", recipient.developerUserId, recipient.projectId))

    const notification = await ctx.db.get(args.notificationId)
    if (notification?.projectId !== recipient.projectId) return "dismissed"

    // Returning the same result for a missing link keeps retries idempotent.
    const links = ctx.db
      .query("notificationMembers")
      .withIndex("by_notification", (q) => q.eq("notificationId", notification._id))

    for await (const link of links) {
      const member = await ctx.db.get(link.memberId)
      if (
        member?.developerUserId === recipient.developerUserId &&
        isRecipientLinkInProject(link, notification, member, recipient.projectId)
      ) {
        await ctx.db.delete(link._id)
      }
    }

    return "dismissed"
  },
})
