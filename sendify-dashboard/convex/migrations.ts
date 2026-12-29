import { v } from "convex/values"
import { internalMutation } from "./_generated/server"

// Start each dry run or reconciliation with cursor: null, then pass continueCursor until isDone.
export const reconcileNotificationRecipients = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), dryRun: v.boolean() },
  returns: v.object({
    continueCursor: v.string(),
    isDone: v.boolean(),
    verified: v.number(),
    quarantined: v.number(),
    unchanged: v.number(),
  }),
  handler: async (ctx, { cursor, dryRun }) => {
    const { page, continueCursor, isDone } = await ctx.db
      .query("notificationMembers")
      .paginate({ cursor, numItems: 100 })

    let verified = 0
    let quarantined = 0
    let unchanged = 0

    for (const link of page) {
      if (link.quarantineReason) {
        unchanged++
        continue
      }

      const [notification, member] = await Promise.all([ctx.db.get(link.notificationId), ctx.db.get(link.memberId)])
      if (!notification || !member || !(await ctx.db.get(notification.projectId))) {
        if (!dryRun) await ctx.db.patch(link._id, { quarantineReason: "missing_reference" })
        quarantined++
        continue
      }

      if (
        notification.projectId !== member.projectId ||
        (link.projectId !== undefined && link.projectId !== notification.projectId)
      ) {
        // A cross-project association lacks evidence for a replacement recipient.
        if (!dryRun) await ctx.db.patch(link._id, { quarantineReason: "project_mismatch" })
        quarantined++
        continue
      }

      if (link.projectId === undefined) {
        if (!dryRun) await ctx.db.patch(link._id, { projectId: notification.projectId })
        verified++
      } else {
        unchanged++
      }
    }

    return { continueCursor, isDone, verified, quarantined, unchanged }
  },
})
