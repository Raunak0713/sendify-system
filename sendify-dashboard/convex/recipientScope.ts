import type { Doc, Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"

export function recipientMembers(ctx: Pick<QueryCtx, "db">, projectId: Id<"projects">, developerUserId: string) {
  return ctx.db
    .query("members")
    .withIndex("by_project_and_recipient", (q) => q.eq("projectId", projectId).eq("developerUserId", developerUserId))
}

export function isRecipientLinkInProject(
  link: Doc<"notificationMembers">,
  notification: Doc<"notifications"> | null,
  member: Doc<"members"> | null,
  projectId: Id<"projects">,
) {
  return (
    !link.quarantineReason &&
    (link.projectId === undefined || link.projectId === projectId) &&
    notification?.projectId === projectId &&
    member?.projectId === projectId
  )
}

export async function getScopedRecipientNotifications(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"projects">,
  developerUserId: string,
) {
  const notifications = new Map<Id<"notifications">, Doc<"notifications">>()
  for await (const member of recipientMembers(ctx, projectId, developerUserId)) {
    const links = ctx.db.query("notificationMembers").withIndex("by_member", (q) => q.eq("memberId", member._id))

    for await (const link of links) {
      if (notifications.has(link.notificationId)) continue
      const notification = await ctx.db.get(link.notificationId)
      if (notification && isRecipientLinkInProject(link, notification, member, projectId)) {
        notifications.set(notification._id, notification)
      }
    }
  }

  return [...notifications.values()]
}
