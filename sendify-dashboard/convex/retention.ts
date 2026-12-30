import { v } from "convex/values"
import { INACTIVE_USER_CLEANUP_HOURS } from "../lib/constants"
import { internal } from "./_generated/api"
import { internalMutation } from "./_generated/server"

const hourMs = 60 * 60 * 1_000
export const NOTIFICATION_PAYLOAD_RETENTION_HOURS = 90 * 24
const parentBatchSize = 25
const linkBatchSize = 100

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now()
    const counts = { initializedMembers: 0, deletedMembers: 0, deletedPayloads: 0, deletedLinks: 0, deletedOrphanLinks: 0 }

    const legacyMembers = await ctx.db.query("members")
      .withIndex("by_last_notification", (q) => q.eq("lastNotificationAt", undefined))
      .take(linkBatchSize)
    for (const member of legacyMembers) {
      const latestLink = await ctx.db.query("notificationMembers")
        .withIndex("by_member", (q) => q.eq("memberId", member._id))
        .order("desc")
        .first()
      await ctx.db.patch(member._id, {
        lastNotificationAt: Math.max(member._creationTime, latestLink?._creationTime ?? 0),
      })
      counts.initializedMembers++
    }

    const inactive = await ctx.db.query("members")
      .withIndex("by_last_notification", (q) => q
        .gte("lastNotificationAt", 0)
        .lt("lastNotificationAt", now - INACTIVE_USER_CLEANUP_HOURS * hourMs),
      )
      .take(parentBatchSize)
    for (const member of inactive) {
      const links = await ctx.db.query("notificationMembers")
        .withIndex("by_member", (q) => q.eq("memberId", member._id))
        .take(linkBatchSize)
      for (const link of links) await ctx.db.delete(link._id)
      counts.deletedLinks += links.length
      if (links.length < linkBatchSize) {
        await ctx.db.delete(member._id)
        counts.deletedMembers++
      }
    }

    const expired = await ctx.db.query("notifications")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", now - NOTIFICATION_PAYLOAD_RETENTION_HOURS * hourMs))
      .take(parentBatchSize)
    for (const notification of expired) {
      const links = await ctx.db.query("notificationMembers")
        .withIndex("by_notification", (q) => q.eq("notificationId", notification._id))
        .take(linkBatchSize)
      for (const link of links) await ctx.db.delete(link._id)
      counts.deletedLinks += links.length
      if (links.length < linkBatchSize) {
        await ctx.db.delete(notification._id)
        counts.deletedPayloads++
      }
    }

    const progress = await ctx.db.query("retentionProgress").first()
    const { page, isDone, continueCursor } = await ctx.db.query("notificationMembers")
      .paginate({ cursor: progress?.orphanCursor ?? null, numItems: linkBatchSize })
    for (const link of page) {
      const [member, payload] = await Promise.all([ctx.db.get(link.memberId), ctx.db.get(link.notificationId)])
      if (!member || !payload || !(await ctx.db.get(payload.projectId))) {
        await ctx.db.delete(link._id)
        counts.deletedOrphanLinks++
      }
    }
    const orphanCursor = isDone ? null : continueCursor
    if (!progress && orphanCursor !== null) await ctx.db.insert("retentionProgress", { orphanCursor })
    if (progress && progress.orphanCursor !== orphanCursor) await ctx.db.patch(progress._id, { orphanCursor })

    if (Object.values(counts).some((count) => count > 0)) console.info("notification_retention", counts)
    return counts
  },
})

export const purgeRemovedMemberLinks = internalMutation({
  args: { memberId: v.id("members") },
  returns: v.null(),
  handler: async (ctx, { memberId }) => {
    if (await ctx.db.get(memberId)) return null
    const links = await ctx.db.query("notificationMembers")
      .withIndex("by_member", (q) => q.eq("memberId", memberId))
      .take(linkBatchSize)
    for (const link of links) await ctx.db.delete(link._id)
    if (links.length > 0) console.info("removed_member_retention", { deletedLinks: links.length })
    if (links.length === linkBatchSize) {
      await ctx.scheduler.runAfter(0, internal.retention.purgeRemovedMemberLinks, { memberId })
    }
    return null
  },
})
