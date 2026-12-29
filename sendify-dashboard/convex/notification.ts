import { v } from "convex/values"
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server"
import { Id } from "./_generated/dataModel"
import { internal } from "./_generated/api"
import { hashProjectSendKey, matchesProjectSendKey } from "./projectSendKey"
import { getRecipientSession } from "./recipientSession"
import { getOwnedProject } from "./ownerIdentity"
import { getScopedRecipientNotifications, isRecipientLinkInProject, recipientMembers } from "./recipientScope"
import { sendNotificationsApiSchema } from "../lib/validations"

import { notificationFields } from "./notificationFields"

export const getNotificationsByProject = query({
  args: {
    projectId: v.id("projects"),
  },
  returns: v.array(v.object({ ...notificationFields.fields, recipientCount: v.number() })),
  handler: async (ctx, args) => {
    if (!(await getOwnedProject(ctx, args.projectId))) return []

    const notifications = await ctx.db
      .query("notifications")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .collect()

    // For each notification, count the number of recipients
    const withCounts = await Promise.all(
      notifications.map(async (n) => {
        const links = await ctx.db
          .query("notificationMembers")
          .withIndex("by_notification", (q) => q.eq("notificationId", n._id))
          .collect()
        const scopedLinks = await Promise.all(links.map(async (link) =>
          isRecipientLinkInProject(link, n, await ctx.db.get(link.memberId), args.projectId),
        ))
        return { ...n, recipientCount: scopedLinks.filter(Boolean).length }
      }),
    )

    return withCounts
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
  args: { projectId: v.id("projects"), developerUserId: v.string() },
  returns: v.array(v.object({ _id: v.id("notifications"), content: v.string() })),
  handler: async (ctx, { projectId, developerUserId }) => {
    if (!await getOwnedProject(ctx, projectId)) return []

    const recent = await getScopedRecipientNotifications(ctx, projectId, developerUserId)
    return recent.sort((a, b) => b._creationTime - a._creationTime)
      .slice(0, 10).map(({ _id, content }) => ({ _id, content }))
  },
})

const acceptedSend = v.object({
  projectId: v.id("projects"),
  notificationId: v.id("notifications"),
})

const sendFailure = v.object({
  error: v.union(
    v.literal("UNAUTHORIZED"),
    v.literal("INVALID_SEND"),
    v.literal("SEND_LIMIT"),
    v.literal("RELAY_UNCONFIGURED"),
  ),
})

type SendFailure = typeof sendFailure.type

export const sendNotifications = action({
  args: {
    userIds: v.array(v.string()),
    content: v.string(),
    buttonText: v.optional(v.string()),
    buttonUrl: v.optional(v.string()),
    projectId: v.string(),
    apiKey: v.optional(v.string()),
  },
  returns: v.union(sendFailure, v.object({
    ...acceptedSend.fields,
    delivery: v.union(v.literal("published"), v.literal("unavailable")),
  })),
  handler: async (ctx, { apiKey, ...request }): Promise<SendFailure | {
    notificationId: Id<"notifications">
    projectId: Id<"projects">
    delivery: "published" | "unavailable"
  }> => {
    const parsed = sendNotificationsApiSchema.safeParse(request)
    if (!parsed.success || (apiKey !== undefined && (!apiKey || apiKey.length > 256))) {
      return { error: "INVALID_SEND" }
    }

    const subject = apiKey === undefined ? (await ctx.auth.getUserIdentity())?.subject : undefined
    if (subject === undefined && apiKey === undefined) return { error: "UNAUTHORIZED" }

    const relayUrl = process.env.SOCKET_SERVER_URL
    const publisherToken = process.env.SOCKET_PUBLISHER_TOKEN
    if (!relayUrl || !publisherToken) return { error: "RELAY_UNCONFIGURED" }

    const { userIds, projectId, content, buttonText, buttonUrl } = parsed.data
    const accepted = await ctx.runMutation(internal.notification.createNotifications, {
      projectId, members: userIds, content, buttonText, buttonUrl, apiKey, subject,
    })

    if ("error" in accepted) return accepted

    let delivery: "published" | "unavailable" = "unavailable"
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5_000)
    try {
      const response = await fetch(`${relayUrl.replace(/\/+$/, "")}/send-notification`, {
        method: "POST",
        redirect: "error",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${publisherToken}`,
        },
        body: JSON.stringify({ ...accepted, userIds, content, buttonText, buttonUrl }),
      })
      if (response.ok) delivery = "published"
    } catch {
      // The transaction is already committed. Report acceptance independently of dispatch.
    } finally {
      clearTimeout(timeout)
    }

    return { ...accepted, delivery }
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
  },
  returns: v.union(sendFailure, acceptedSend),
  handler: async (ctx, args): Promise<SendFailure | typeof acceptedSend.type> => {
    const projectId = ctx.db.normalizeId("projects", args.projectId)
    const project = projectId ? await ctx.db.get(projectId) : null
    if (!project) return { error: "UNAUTHORIZED" }

    const owner = await ctx.db.get(project.ownerId)
    if (!owner) return { error: "UNAUTHORIZED" }

    const authorized = args.apiKey === undefined
      ? args.subject === owner.clerkId
      : await matchesProjectSendKey(project, args.apiKey)
    if (!authorized) return { error: "UNAUTHORIZED" }

    // Total allowed = free credits (100 per credit) + direct purchases
    const TotalAllowedNotifications = owner.totalCredits * 100 + (owner.totalPurchasedNotifications ?? 0)
    const sentNotifications = owner.notificationSent || 0
    const remainingNotifications = TotalAllowedNotifications - sentNotifications
    const notificationsToSend = args.members.length

    if (notificationsToSend > remainingNotifications) {
      return { error: "SEND_LIMIT" }
    }

    if (args.apiKey !== undefined && project.APIKEY !== undefined) {
      await ctx.db.patch(project._id, {
        APIKEY: undefined,
        sendKeyHash: project.sendKeyHash ?? await hashProjectSendKey(args.apiKey),
      })
    }

    const memberIds: Id<"members">[] = []
    for (const devUserId of args.members) {
      const member = await recipientMembers(ctx, project._id, devUserId).first()

      if (!member) {
        const newMemberId = await ctx.db.insert("members", {
          developerUserId: devUserId,
          projectId: project._id,
        })
        memberIds.push(newMemberId)
      } else {
        memberIds.push(member._id)
      }
    }

    const notificationId = await ctx.db.insert("notifications", {
      projectId: project._id,
      content: args.content,
      buttonText: args.buttonText,
      buttonUrl: args.buttonUrl,
    })

    for (const memberId of memberIds) {
      await ctx.db.insert("notificationMembers", {
        notificationId,
        memberId,
        projectId: project._id,
      })
    }

    const totalSent = sentNotifications + notificationsToSend
    const creditsUsed = Math.floor(totalSent / 100)
    const newRemainingCredits = owner.totalCredits - creditsUsed

    await ctx.db.patch(owner._id, {
      notificationSent: totalSent,
      remainingCredits: newRemainingCredits,
    })

    return { projectId: project._id, notificationId }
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
