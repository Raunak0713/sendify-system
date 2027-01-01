import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";

const millisecondsPerDay = 86_400_000;
export const DEMO_RETENTION_DAYS = 30;

const notificationBatch = 25;
const rowBatch = 100;

// Each run deletes one bounded batch and schedules the next until nothing has expired.
// The retention table in README.md describes the rule for each kind of record.
export const sweep = internalMutation({
  args: { membersAfter: v.optional(v.number()) },
  handler: async (ctx, { membersAfter = 0 }) => {
    const now = Date.now();
    const cutoff = now - DEMO_RETENTION_DAYS * millisecondsPerDay;
    const deleted = { notifications: 0, links: 0, sendRequests: 0, quotas: 0, members: 0 };

    const notifications = await ctx.db
      .query("notifications")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
      .take(notificationBatch);
    for (const { _id } of notifications) {
      const links = await ctx.db
        .query("notificationMembers")
        .withIndex("by_notification", (q) => q.eq("notificationId", _id))
        .take(rowBatch);
      for (const link of links) await ctx.db.delete(link._id);
      deleted.links += links.length;
      // Keep the notification until its last link is gone, so no link points at nothing.
      if (links.length < rowBatch) {
        await ctx.db.delete(_id);
        deleted.notifications++;
      }
    }

    const sendRequests = await ctx.db
      .query("demoSendRequests")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
      .take(rowBatch);
    for (const { _id } of sendRequests) await ctx.db.delete(_id);
    deleted.sendRequests = sendRequests.length;

    const quotas = await ctx.db
      .query("demoSendQuotas")
      .withIndex("by_day", (q) => q.lt("day", Math.floor(now / millisecondsPerDay)))
      .take(rowBatch);
    for (const { _id } of quotas) await ctx.db.delete(_id);
    deleted.quotas = quotas.length;

    // Recipients are checked last, because deleting links is what leaves one unused.
    const moreExpired = notifications.length === notificationBatch ||
      deleted.notifications < notifications.length ||
      sendRequests.length === rowBatch || quotas.length === rowBatch;
    let checkedUntil = membersAfter;
    let done = false;
    if (!moreExpired) {
      const members = await ctx.db
        .query("members")
        .withIndex("by_creation_time", (q) => q.gt("_creationTime", membersAfter).lt("_creationTime", cutoff))
        .take(rowBatch);
      for (const { _id } of members) {
        const link = await ctx.db
          .query("notificationMembers")
          .withIndex("by_member", (q) => q.eq("memberId", _id))
          .first();
        if (link) continue;
        await ctx.db.delete(_id);
        deleted.members++;
      }
      checkedUntil = members.at(-1)?._creationTime ?? membersAfter;
      done = members.length < rowBatch;
    }

    console.info("demo_retention", { ...deleted, done });
    if (!done) await ctx.scheduler.runAfter(0, internal.retention.sweep, { membersAfter: checkedUntil });
    return { ...deleted, done };
  },
});
