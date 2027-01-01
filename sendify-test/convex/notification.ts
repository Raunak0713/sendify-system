import { ConvexError, v } from "convex/values";
import { mutation } from "./_generated/server";
import { parseDemoSendInput } from "./demoSendInput";
import { requireOwnedProject } from "./projectAuthority";

const dailyRecipientLimit = 50;
const millisecondsPerDay = 86_400_000;

export const createNotifications = mutation({
  args: {
    projectId: v.string(),
    userIds: v.array(v.string()),
    content: v.string(),
    buttonText: v.optional(v.string()),
    buttonUrl: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const send = parseDemoSendInput(args);
    if (!send) throw new ConvexError({ code: "INVALID_SEND" });

    const projectId = ctx.db.normalizeId("projects", send.projectId);
    if (!projectId) throw new ConvexError({ code: "FORBIDDEN" });
    const project = await requireOwnedProject(ctx, projectId);

    const { idempotencyKey, ...sendRequest } = send;
    const request = JSON.stringify(sendRequest);
    if (idempotencyKey !== undefined) {
      const previous = await ctx.db
        .query("demoSendRequests")
        .withIndex("by_project_and_key", (q) => q.eq("projectId", projectId).eq("idempotencyKey", idempotencyKey))
        .unique();
      if (previous) {
        if (previous.request !== request) throw new ConvexError({ code: "IDEMPOTENCY_CONFLICT" });
        return { notificationId: previous.notificationId };
      }
    }

    const day = Math.floor(Date.now() / millisecondsPerDay);
    const quota = await ctx.db
      .query("demoSendQuotas")
      .withIndex("by_owner", (q) => q.eq("ownerId", project.ownerId))
      .unique();
    const recipientsSent = (quota?.day === day ? quota.recipientsSent : 0) + send.userIds.length;
    if (recipientsSent > dailyRecipientLimit) {
      throw new ConvexError({ code: "SEND_LIMIT" });
    }
    if (quota) {
      await ctx.db.patch(quota._id, { day, recipientsSent });
    } else {
      await ctx.db.insert("demoSendQuotas", { ownerId: project.ownerId, day, recipientsSent });
    }

    const notificationId = await ctx.db.insert("notifications", {
      projectId,
      senderOwnerId: project.ownerId,
      content: send.content,
      buttonText: send.buttonText,
      buttonUrl: send.buttonUrl,
    });

    for (const developerUserId of send.userIds) {
      const member = await ctx.db
        .query("members")
        .withIndex("by_project_and_recipient", (q) => q.eq("projectId", projectId).eq("developerUserId", developerUserId))
        .first();
      const memberId = member?._id ?? await ctx.db.insert("members", { projectId, developerUserId });
      await ctx.db.insert("notificationMembers", { notificationId, memberId, recipientSubject: developerUserId });
    }

    if (idempotencyKey !== undefined) {
      await ctx.db.insert("demoSendRequests", { projectId, idempotencyKey, request, notificationId });
    }

    return { notificationId };
  },
});
