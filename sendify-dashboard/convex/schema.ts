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

  billingOrders: defineTable({
    ownerId: v.id("owners"),
    idempotencyKey: v.string(),
    quoteVersion: v.number(),
    quote: v.union(v.object({ packId: v.string() }), v.object({ amountPaise: v.number() })),
    amount: v.number(),
    currency: v.literal("INR"),
    notifications: v.number(),
    receipt: v.string(),
    providerOrderId: v.optional(v.string()),
  })
    .index("by_owner_and_intent", ["ownerId", "idempotencyKey"])
    .index("by_provider_order", ["providerOrderId"]),

  projects: defineTable({
    ownerId: v.id("owners"),
    name: v.string(),
    APIKEY: v.optional(v.string()),
    sendKeyHash: v.optional(v.string()),
    sendKeyVersion: v.optional(v.number()),
  }).index("by_owner", ["ownerId"]),

  notifications: defineTable({
    projectId: v.id("projects"),
    content: v.string(),
    buttonText: v.optional(v.string()),
    buttonUrl: v.optional(v.string()),
  }).index("by_project", ["projectId"]),

  members: defineTable({
    projectId: v.id("projects"),
    developerUserId: v.string(),
  })
    .index("by_project_and_recipient", ["projectId", "developerUserId"])
    .index("by_projectId", ["projectId"]),

  recipientSessions: defineTable({
    projectId: v.id("projects"),
    developerUserId: v.string(),
    tokenDigest: v.string(),
    expiresAt: v.number(),
  }).index("by_digest", ["tokenDigest"]),

  notificationMembers: defineTable({
    notificationId: v.id("notifications"),
    memberId: v.id("members"),
    projectId: v.optional(v.id("projects")),
    quarantineReason: v.optional(v.union(v.literal("missing_reference"), v.literal("project_mismatch"))),
  })
    .index("by_notification", ["notificationId"])
    .index("by_member", ["memberId"]),

  notificationDismissalAudits: defineTable({
    projectId: v.id("projects"),
    memberId: v.id("members"),
    actorOwnerId: v.id("owners"),
    removedCount: v.number(),
  }).index("by_project", ["projectId"]),
})
