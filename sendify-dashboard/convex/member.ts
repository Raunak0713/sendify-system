import { action, internalMutation, internalQuery, mutation } from "./_generated/server"
import { internal } from "./_generated/api"
import { v } from "convex/values"
import type { Doc } from "./_generated/dataModel"
import { notificationFields } from "./notificationFields"
import { getRecipientSession } from "./recipientSession"

const recipientHistory = v.union(v.array(notificationFields), v.null())

export const getNotifications = action({
  args: { recipientSessionToken: v.string() },
  returns: recipientHistory,
  handler: async (ctx, { recipientSessionToken }): Promise<Doc<"notifications">[] | null> => {
    return ctx.runQuery(internal.member.getRecipientHistory, { recipientSessionToken, now: Date.now() })
  },
})

export const getRecipientHistory = internalQuery({
  args: { recipientSessionToken: v.string(), now: v.number() },
  returns: recipientHistory,
  handler: async (ctx, { recipientSessionToken, now }) => {
    const session = await getRecipientSession(ctx, recipientSessionToken, now)
    if (!session) return null

    const members = await ctx.db
      .query("members")
      .withIndex("byDeveloperUserId", (q) => q.eq("developerUserId", session.developerUserId))
      .filter((q) => q.eq(q.field("projectId"), session.projectId))
      .collect()

    const links = (await Promise.all(members.map((member) => ctx.db
      .query("notificationMembers")
      .withIndex("by_member", (q) => q.eq("memberId", member._id))
      .collect()))).flat()
    const notifications = await Promise.all([...new Set(links.map((link) => link.notificationId))]
      .map((id) => ctx.db.get(id)))

    return notifications.filter((n): n is Doc<"notifications"> => n?.projectId === session.projectId)
  },
})

export const deleteUserNotifications = mutation({
  args: {
    developerUserId: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = (await ctx.auth.getUserIdentity())?.subject
    if (!identity) throw new Error("Not authenticated")

    // Find the user in the `members` table
    const member = await ctx.db
      .query("members")
      .withIndex("byDeveloperUserId", (q) => q.eq("developerUserId", args.developerUserId))
      .first()

    if (!member) return

    // Find notifications linked to this member
    const notifications = await ctx.db
      .query("notificationMembers")
      .withIndex("by_member", (q) => q.eq("memberId", member._id))
      .collect()

    if (notifications.length === 0) return

    // Delete all found notification memberships
    await Promise.all(notifications.map((notification) => ctx.db.delete(notification._id)))
  },
})

export const deleteInactiveUsers = internalMutation({
  handler: async (ctx) => {
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000
    const cutoff = Date.now() - THIRTY_DAYS_MS

    const members = await ctx.db.query("members").collect()

    for (const member of members) {
      const recentNotification = await ctx.db
        .query("notificationMembers")
        .withIndex("by_member", (q) => q.eq("memberId", member._id))
        .order("desc")
        .first()

      if (!recentNotification || recentNotification._creationTime < cutoff) {
        const notificationMembersToDelete = await ctx.db
          .query("notificationMembers")
          .withIndex("by_member", (q) => q.eq("memberId", member._id))
          .collect()

        for (const notificationMember of notificationMembersToDelete) {
          await ctx.db.delete(notificationMember._id)
        }

        // Delete the member
        await ctx.db.delete(member._id)
      }
    }
  },
})

export const deleteMember = mutation({
  args: {
    id: v.id("members"),
  },
  handler: async (ctx, args) => {
    const identity = (await ctx.auth.getUserIdentity())?.subject
    if (!identity) throw new Error("Not authenticated")

    // Verify that the caller owns the project this member belongs to
    const member = await ctx.db.get(args.id)
    if (!member) throw new Error("Member not found")
    const project = await ctx.db.get(member.projectId)
    if (!project) throw new Error("Project not found")
    const owner = await ctx.db.get(project.ownerId)
    if (!owner || owner.clerkId !== identity) throw new Error("Access denied")

    await ctx.db.delete(args.id)
  },
})
