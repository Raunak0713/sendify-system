import { internalMutation, mutation, query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { requireOwnedProject, requireSubject } from "./projectAuthority";

async function getRecipientScope(ctx: QueryCtx, suppliedProjectId: string) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError("Unauthorized");

  const projectId = ctx.db.normalizeId("projects", suppliedProjectId);
  if (!projectId || !(await ctx.db.get(projectId))) return null;

  const members = await ctx.db
    .query("members")
    .withIndex("by_project_and_recipient", (q) =>
      q.eq("projectId", projectId).eq("developerUserId", identity.subject),
    )
    .collect();

  return { projectId, recipientSubject: identity.subject, members };
}

const defaultHistoryPageSize = 25;
const maxHistoryPageSize = 200;

const historyItem = v.object({
  _id: v.id("notifications"),
  _creationTime: v.number(),
  projectId: v.id("projects"),
  content: v.string(),
  buttonText: v.optional(v.string()),
  buttonUrl: v.optional(v.string()),
});

// A cursor names the last delivered link, so new arrivals cannot shift later pages.
function parseHistoryCursor(cursor: string) {
  const match = /^(\d+(?:\.\d+)?):([a-zA-Z0-9;_]+)$/.exec(cursor);
  if (!match) throw new ConvexError({ code: "INVALID_HISTORY" });
  return { creationTime: Number(match[1]), id: match[2] };
}

export const getNotifications = query({
  args: { projectId: v.string(), cursor: v.optional(v.string()), limit: v.optional(v.number()) },
  returns: v.object({ notifications: v.array(historyItem), nextCursor: v.union(v.string(), v.null()) }),
  handler: async (ctx, { projectId, cursor, limit = defaultHistoryPageSize }) => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxHistoryPageSize) {
      throw new ConvexError({ code: "INVALID_HISTORY" });
    }
    const after = cursor === undefined ? null : parseHistoryCursor(cursor);
    const scope = await getRecipientScope(ctx, projectId);
    if (!scope) return { notifications: [], nextCursor: null };

    const candidates: Doc<"notificationMembers">[] = [];
    for (const member of scope.members) {
      candidates.push(...await ctx.db
        .query("notificationMembers")
        .withIndex("by_member", (q) => {
          const links = q.eq("memberId", member._id);
          return after ? links.lte("_creationTime", after.creationTime) : links;
        })
        .order("desc")
        // One row can be the cursor itself and one more shows whether another page exists.
        .take(limit + 2));
    }
    const links = candidates
      .filter((link) => !after || link._creationTime < after.creationTime ||
        (link._creationTime === after.creationTime && link._id < after.id))
      .sort((a, b) => b._creationTime - a._creationTime || (a._id < b._id ? 1 : -1));
    const page = links.slice(0, limit);

    const notifications = new Map<Id<"notifications">, Doc<"notifications">>();
    for (const link of page) {
      // Old links lack a trusted binding between the external identifier and the signed-in recipient.
      if (link.recipientSubject !== scope.recipientSubject || notifications.has(link.notificationId)) continue;
      const notification = await ctx.db.get(link.notificationId);
      if (notification?.projectId === scope.projectId) {
        notifications.set(notification._id, notification);
      }
    }

    const last = page.at(-1);
    return {
      notifications: [...notifications.values()]
        .map(({ _id, _creationTime, projectId, content, buttonText, buttonUrl }) => ({
          _id, _creationTime, projectId, content, buttonText, buttonUrl,
        })),
      nextCursor: last && links.length > limit ? `${last._creationTime}:${last._id}` : null,
    };
  },
});

const resetBatchSize = 200;

// Empties only the signed-in recipient's inbox, so the sample scenario can start again.
export const resetInbox = mutation({
  args: { projectId: v.string() },
  returns: v.object({ done: v.boolean() }),
  handler: async (ctx, { projectId }) => {
    const scope = await getRecipientScope(ctx, projectId);
    let remaining = resetBatchSize;
    for (const member of scope?.members ?? []) {
      const links = await ctx.db
        .query("notificationMembers")
        .withIndex("by_member", (q) => q.eq("memberId", member._id))
        .take(remaining);
      for (const link of links) await ctx.db.delete(link._id);
      remaining -= links.length;
      if (remaining === 0) return { done: false };
    }
    return { done: true };
  },
});

export const dismissNotification = mutation({
  args: { projectId: v.string(), notificationId: v.string() },
  handler: async (ctx, args) => {
    const scope = await getRecipientScope(ctx, args.projectId);
    if (!scope) return;

    const notificationId = ctx.db.normalizeId("notifications", args.notificationId);
    if (!notificationId) return;
    const notification = await ctx.db.get(notificationId);
    if (notification?.projectId !== scope.projectId) return;

    for (const member of scope.members) {
      const links = await ctx.db
        .query("notificationMembers")
        .withIndex("by_member", (q) => q.eq("memberId", member._id))
        .filter((q) => q.and(
          q.eq(q.field("notificationId"), notificationId),
          q.eq(q.field("recipientSubject"), scope.recipientSubject),
        ))
        .collect();

      for (const link of links) {
        await ctx.db.delete(link._id);
      }
    }
  },
});

export const deleteInactiveUsers = internalMutation({
  handler: async (ctx) => {
    const oneMinuteAgo = new Date(Date.now() - 60000); 

    const members = await ctx.db.query("members").collect();

    for (const member of members) {
      const recentNotification = await ctx.db
        .query("notificationMembers")
        .withIndex("by_member", (q) => q.eq("memberId", member._id))
        .order("desc")
        .first();

      if (!recentNotification || recentNotification._creationTime < oneMinuteAgo.getTime()) {
        const notificationMembersToDelete = await ctx.db
          .query("notificationMembers")
          .withIndex("by_member", (q) => q.eq("memberId", member._id))
          .collect();

        for (const notificationMember of notificationMembersToDelete) {
          await ctx.db.delete(notificationMember._id);
        }

        // Delete the member
        await ctx.db.delete(member._id);
      }
    }
  },
});

export const deleteMember = mutation({
  args: { id: v.id("members") },
  handler: async (ctx, { id }) => {
    await requireSubject(ctx);
    const member = await ctx.db.get(id);
    if (!member) throw new ConvexError({ code: "FORBIDDEN" });
    await requireOwnedProject(ctx, member.projectId);

    const links = await ctx.db
      .query("notificationMembers")
      .withIndex("by_member", (q) => q.eq("memberId", id))
      .collect();
    for (const link of links) {
      await ctx.db.delete(link._id);
    }
    await ctx.db.delete(id);
  },
});
