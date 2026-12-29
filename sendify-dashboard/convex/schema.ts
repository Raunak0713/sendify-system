import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"

export default defineSchema({
  owners: defineTable({
    name: v.string(),
    email: v.string(),
    clerkId: v.string(),
    profileImg: v.string(),
    maxProjects: v.number(),
    totalNotifications: v.number(),
    totalCredits: v.number(),
    remainingCredits: v.number(),
    notificationSent: v.number(),
    totalPurchasedNotifications: v.optional(v.number()),
    razorpayPaymentId: v.optional(v.string()),
  }).index("by_clerk_id", ["clerkId"]),

  projects: defineTable({
    ownerId: v.id("owners"),
    name: v.string(),
    APIKEY: v.string(),
  }).index("by_owner", ["ownerId"]),

  notifications: defineTable({
    projectId: v.id("projects"),
    content: v.string(),
    buttonText: v.optional(v.string()),
    buttonUrl: v.optional(v.string()),
  }),

  members: defineTable({
    projectId: v.id("projects"),
    developerUserId: v.string(),
  })
    .index("byDeveloperUserId", ["developerUserId"])
    .index("by_projectId", ["projectId"]),

  notificationMembers: defineTable({
    notificationId: v.id("notifications"),
    memberId: v.id("members"),
  })
    .index("by_notification", ["notificationId"])
    .index("by_member", ["memberId"]),
})
