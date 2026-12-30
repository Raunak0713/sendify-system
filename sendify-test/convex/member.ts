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

export const getNotifications = query({
  args: { projectId: v.string() },
  handler: async (ctx, { projectId }) => {
    const scope = await getRecipientScope(ctx, projectId);
    if (!scope) return [];

    const notifications = new Map<Id<"notifications">, Doc<"notifications">>();
    for (const member of scope.members) {
      const links = await ctx.db
        .query("notificationMembers")
        .withIndex("by_member", (q) => q.eq("memberId", member._id))
        .collect();

      for (const link of links) {
        // Old links lack a trusted binding between the external identifier and the signed-in recipient.
        if (link.recipientSubject !== scope.recipientSubject || notifications.has(link.notificationId)) continue;
        const notification = await ctx.db.get(link.notificationId);
        if (notification?.projectId === scope.projectId) {
          notifications.set(notification._id, notification);
        }
      }
    }

    return [...notifications.values()]
      .sort((a, b) => b._creationTime - a._creationTime)
      .map(({ _id, _creationTime, projectId, content, buttonText, buttonUrl }) => ({
        _id, _creationTime, projectId, content, buttonText, buttonUrl,
      }));
  },
});

export const deleteUserNotifications = mutation({
  args: {
    developerUserId: v.string(),
  },
  handler: async (ctx, args) => {
    // Step 1: Find the user in the `members` table
    const member = await ctx.db
      .query("members")
      .withIndex("byDeveloperUserId", (q) => q.eq("developerUserId", args.developerUserId))
      .first();

    if (!member) {
      console.log(`❌ No member found for developerUserId: ${args.developerUserId}`);
      return;
    }

    // Step 2: Find notifications linked to this member in `notificationMembers`
    const notifications = await ctx.db
      .query("notificationMembers")
      .withIndex("by_member", (q) => q.eq("memberId", member._id))
      .collect();

    if (notifications.length === 0) {
      console.log(`✅ No notifications found for user: ${args.developerUserId}`);
      return;
    }

    // Step 3: Delete all found notifications from `notificationMembers`
    await Promise.all(
      notifications.map((notification) =>
        ctx.db.delete(notification._id)
      )
    );

    console.log(`🗑️ Deleted ${notifications.length} notifications for user: ${args.developerUserId}`);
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
