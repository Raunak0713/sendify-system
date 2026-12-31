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

export async function hasScopedNotificationLink(
  ctx: Pick<QueryCtx, "db">, projectId: Id<"projects">, developerUserId: string, notification: Doc<"notifications">,
) {
  if (notification.projectId !== projectId) return false
  const links = ctx.db.query("notificationMembers")
    .withIndex("by_notification", (q) => q.eq("notificationId", notification._id))
  for await (const link of links) {
    const destination = await ctx.db.get(link.memberId)
    if (destination?.developerUserId === developerUserId &&
        isRecipientLinkInProject(link, notification, destination, projectId)) return true
  }
  return false
}

export async function getScopedRecipientNotificationPage(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"projects">,
  developerUserId: string,
  cursor: string | null,
  numItems: number,
) {
  const [member, duplicate] = await recipientMembers(ctx, projectId, developerUserId).take(2)
  if (!member) return { page: [], continueCursor: "", isDone: true }

  function cursorFor(prefix: string) {
    return cursor?.startsWith(prefix) ? cursor.slice(prefix.length) : null
  }

  // When an old identity has multiple member records, use the project timeline
  // as a stable cursor over all its links without joining histories in memory.
  if (cursor?.startsWith("project:") || (!cursor && duplicate)) {
    const timeline = await ctx.db.query("notifications")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .order("desc")
      .paginate({ cursor: cursorFor("project:"), numItems })
    const page = []
    for (const notification of timeline.page) {
      if (await hasScopedNotificationLink(ctx, projectId, developerUserId, notification)) page.push(notification)
    }
    return { page, isDone: timeline.isDone, continueCursor: `project:${timeline.continueCursor}` }
  }

  const timeline = await ctx.db.query("notificationMembers")
    .withIndex("by_member", (q) => q.eq("memberId", member._id))
    .order("desc")
    .paginate({ cursor: cursorFor("member:"), numItems })
  const candidates = await Promise.all(timeline.page.map(async (link) => {
    const notification = await ctx.db.get(link.notificationId)
    if (!notification || !isRecipientLinkInProject(link, notification, member, projectId)) return null

    // Earlier retries could create duplicate historical links. A single
    // canonical association prevents duplicate notifications across pages.
    const canonical = await ctx.db.query("notificationMembers")
      .withIndex("by_notification_and_member", (q) =>
        q.eq("notificationId", link.notificationId).eq("memberId", member._id))
      .filter((q) => q.and(
        q.eq(q.field("quarantineReason"), undefined),
        q.or(q.eq(q.field("projectId"), undefined), q.eq(q.field("projectId"), projectId)),
      ))
      .order("desc")
      .first()
    return canonical?._id === link._id ? notification : null
  }))
  const page = candidates.filter((notification): notification is Doc<"notifications"> => notification !== null)
  return { page, isDone: timeline.isDone, continueCursor: `member:${timeline.continueCursor}` }
}
