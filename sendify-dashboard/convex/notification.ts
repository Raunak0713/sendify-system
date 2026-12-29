import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import type { Id } from "./_generated/dataModel"
import { notificationFields } from "./notificationFields"
import { getOwnedProject } from "./ownerIdentity"
import { getRecipientSession } from "./recipientSession"
import { isRecipientLinkInProject, recipientMembers } from "./recipientScope"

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

export const createNotifications = mutation({
  args: {
    members: v.array(v.string()),
    content: v.string(),
    buttonText: v.optional(v.string()),
    buttonUrl: v.optional(v.string()),
    projectId: v.id("projects"),
  },
  returns: v.id("notifications"),
  handler: async (ctx, args) => {
    const project = await ctx.db.get(args.projectId)
    if (!project) throw new Error("No Project Found")

    const identity = (await ctx.auth.getUserIdentity())?.subject
    if (!identity) throw new Error("Not authenticated")

    const owner = await ctx.db.get(project.ownerId)
    if (!owner) throw new Error("No Owner Found")
    if (owner.clerkId !== identity) throw new Error("Access denied — you do not own this project")

    // Total allowed = free credits (100 per credit) + direct purchases
    const TotalAllowedNotifications = owner.totalCredits * 100 + (owner.totalPurchasedNotifications ?? 0)
    const sentNotifications = owner.notificationSent || 0
    const remainingNotifications = TotalAllowedNotifications - sentNotifications
    const notificationsToSend = args.members.length

    if (notificationsToSend > remainingNotifications) {
      throw new Error(
        `⚠️ Buy extra credits. Remaining Notifications: ${remainingNotifications}, Notifications To Send: ${notificationsToSend}`,
      )
    }

    const memberIds: Id<"members">[] = []
    for (const devUserId of args.members) {
      const member = await recipientMembers(ctx, args.projectId, devUserId).first()

      if (!member) {
        const newMemberId = await ctx.db.insert("members", {
          developerUserId: devUserId,
          projectId: args.projectId,
        })
        memberIds.push(newMemberId)
      } else {
        memberIds.push(member._id)
      }
    }

    const notificationId = await ctx.db.insert("notifications", {
      projectId: args.projectId,
      content: args.content,
      buttonText: args.buttonText,
      buttonUrl: args.buttonUrl,
    })

    for (const memberId of memberIds) {
      await ctx.db.insert("notificationMembers", {
        notificationId,
        memberId,
        projectId: args.projectId,
      })
    }

    const totalSent = sentNotifications + notificationsToSend
    const creditsUsed = Math.floor(totalSent / 100)
    const newRemainingCredits = owner.totalCredits - creditsUsed

    await ctx.db.patch(owner._id, {
      notificationSent: totalSent,
      remainingCredits: newRemainingCredits,
    })

    console.info(
      `[NOTIFICATION] Created ${notificationsToSend} notification(s) for project ${args.projectId} (${newRemainingCredits} credits remaining)`,
    )

    return notificationId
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
