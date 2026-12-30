import { action, internalMutation, internalQuery, mutation, type ActionCtx } from "./_generated/server"
import { internal } from "./_generated/api"
import { ConvexError, v } from "convex/values"
import type { Doc } from "./_generated/dataModel"
import { notificationFields } from "./notificationFields"
import { getOwnedProject } from "./ownerIdentity"
import { getRecipientSession } from "./recipientSession"
import { getScopedRecipientNotificationPage, isRecipientLinkInProject } from "./recipientScope"

import { HISTORY_PAGE_SIZE, isHistoryCursor } from "../lib/history-pagination"
import { consumeBudget, enforceBudget } from "./requestLimits"

const historyPage = v.object({
  page: v.array(notificationFields),
  continueCursor: v.string(),
  isDone: v.boolean(),
})
const recipientHistoryPage = v.union(historyPage, v.null())

type HistoryPage = typeof historyPage.type

export const getNotifications = action({
  args: { recipientSessionToken: v.string() },
  returns: v.union(v.array(notificationFields), v.null()),
  handler: async (ctx, { recipientSessionToken }): Promise<Doc<"notifications">[] | null> => {
    if (!(await admitRecipientRead(ctx, recipientSessionToken))) return null
    const history = await ctx.runQuery(internal.member.getRecipientHistory, {
      recipientSessionToken, now: Date.now(), cursor: null,
    })
    return history?.page ?? null
  },
})

export const getNotificationPage = action({
  args: { recipientSessionToken: v.string(), cursor: v.optional(v.string()) },
  returns: recipientHistoryPage,
  handler: async (ctx, { recipientSessionToken, cursor }): Promise<HistoryPage | null> => {
    if (cursor !== undefined && !isHistoryCursor(cursor)) throw new ConvexError("Invalid history cursor")
    if (!(await admitRecipientRead(ctx, recipientSessionToken))) return null
    return ctx.runQuery(internal.member.getRecipientHistory, { recipientSessionToken, now: Date.now(), cursor: cursor ?? null })
  },
})

async function admitRecipientRead(ctx: ActionCtx, recipientSessionToken: string): Promise<boolean> {
  const decision = await ctx.runMutation(internal.member.consumeRecipientReadBudget, { recipientSessionToken })
  if (typeof decision === "number") enforceBudget(decision)
  return decision === true
}

export const consumeRecipientReadBudget = internalMutation({
  args: { recipientSessionToken: v.string() },
  returns: v.union(v.boolean(), v.number()),
  handler: async (ctx, { recipientSessionToken }) => {
    const recipient = await getRecipientSession(ctx, recipientSessionToken)
    if (!recipient) return false
    return await consumeBudget(ctx, "GET_NOTIFICATIONS", recipient.developerUserId, recipient.projectId) ?? true
  },
})

export const getRecipientHistory = internalQuery({
  args: { recipientSessionToken: v.string(), now: v.number(), cursor: v.union(v.string(), v.null()) },
  returns: recipientHistoryPage,
  handler: async (ctx, { recipientSessionToken, now, cursor }) => {
    const session = await getRecipientSession(ctx, recipientSessionToken, now)
    if (!session) return null

    const history = await getScopedRecipientNotificationPage(ctx, session.projectId, session.developerUserId, cursor, HISTORY_PAGE_SIZE)
    return {
      ...history,
      page: history.page.map(({ _id, _creationTime, projectId, content, buttonText, buttonUrl }) => ({
        _id, _creationTime, projectId, content, buttonText, buttonUrl,
      })),
    }
  },
})

export const deleteUserNotifications = mutation({
  args: {
    projectId: v.id("projects"),
    memberId: v.id("members"),
  },
  returns: v.object({ removedCount: v.number() }),
  handler: async (ctx, args) => {
    const project = await getOwnedProject(ctx, args.projectId)
    if (!project) throw new ConvexError("Forbidden")

    const member = await ctx.db.get(args.memberId)
    if (member?.projectId !== project._id) throw new ConvexError("Forbidden")

    const links = ctx.db
      .query("notificationMembers")
      .withIndex("by_member", (q) => q.eq("memberId", member._id))

    let removedCount = 0
    for await (const link of links) {
      const notification = await ctx.db.get(link.notificationId)
      if (isRecipientLinkInProject(link, notification, member, project._id)) {
        await ctx.db.delete(link._id)
        removedCount++
      }
    }

    await ctx.db.insert("notificationDismissalAudits", {
      projectId: project._id,
      memberId: member._id,
      actorOwnerId: project.ownerId,
      removedCount,
    })

    return { removedCount }
  },
})

export const deleteMember = mutation({
  args: {
    id: v.id("members"),
  },
  handler: async (ctx, args) => {
    const member = await ctx.db.get(args.id)
    if (!member) throw new Error("Member not found")
    if (!(await getOwnedProject(ctx, member.projectId))) throw new Error("Access denied")

    await ctx.db.delete(args.id)
    await ctx.scheduler.runAfter(0, internal.retention.purgeRemovedMemberLinks, { memberId: args.id })
  },
})
