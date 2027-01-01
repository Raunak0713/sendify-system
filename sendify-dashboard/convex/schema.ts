import { relayErrorCode } from "../lib/relay-publication"
import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"
import { requestOperation } from "./requestLimitFields"

const notificationSendBudget = v.optional(v.object({
  count: v.number(),
  resetAt: v.number(),
}))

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
    notificationSendBudget,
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
    settledPaymentId: v.optional(v.string()),
  })
    .index("by_owner", ["ownerId"])
    .index("by_owner_and_intent", ["ownerId", "idempotencyKey"])
    .index("by_provider_order", ["providerOrderId"]),

  billingPayments: defineTable({
    orderId: v.id("billingOrders"),
    providerPaymentId: v.string(),
    status: v.union(v.literal("authorized"), v.literal("failed"), v.literal("captured"), v.literal("refunded")),
    refundedAmount: v.number(),
  })
    .index("by_provider_payment", ["providerPaymentId"])
    .index("by_order_and_status", ["orderId", "status"]),

  billingProviderEvents: defineTable({
    providerEventId: v.string(),
    orderId: v.id("billingOrders"),
    providerPaymentId: v.string(),
    status: v.union(v.literal("authorized"), v.literal("failed"), v.literal("captured"), v.literal("refunded")),
    outcome: v.string(),
  }).index("by_provider_event", ["providerEventId"]),

  billingLedger: defineTable({
    orderId: v.id("billingOrders"),
    ownerId: v.id("owners"),
    providerPaymentId: v.string(),
    providerEventId: v.optional(v.string()),
    type: v.union(v.literal("capture"), v.literal("refund")),
    notifications: v.number(),
    refundedAmount: v.number(),
  }).index("by_order", ["orderId"]),

  notificationDebits: defineTable({
    ownerId: v.id("owners"),
    chargedBefore: v.number(),
    notifications: v.number(),
  }).index("by_owner", ["ownerId"]),

  projects: defineTable({
    ownerId: v.id("owners"),
    name: v.string(),
    APIKEY: v.optional(v.string()),
    sendKeyHash: v.optional(v.string()),
    sendKeyVersion: v.optional(v.number()),
    deletingAt: v.optional(v.number()),
    notificationSendBudget,
  }).index("by_owner", ["ownerId"]),

  projectDeletions: defineTable({
    projectId: v.id("projects"),
    ownerId: v.id("owners"),
    projectName: v.optional(v.string()),
    recordsRemoved: v.number(),
    revision: v.number(),
    nextBatchAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    lastError: v.optional(v.literal("batch_failed")),
  })
    .index("by_project", ["projectId"])
    .index("by_owner_and_completed", ["ownerId", "completedAt"])
    .index("by_next_batch", ["nextBatchAt"]),

  notifications: defineTable({
    projectId: v.id("projects"),
    content: v.string(),
    acceptedRecipientCount: v.optional(v.number()),
    buttonText: v.optional(v.string()),
    buttonUrl: v.optional(v.string()),
  }).index("by_project", ["projectId"]),

  notificationOutbox: defineTable({
    projectId: v.id("projects"),
    notificationId: v.id("notifications"),
    userIds: v.optional(v.array(v.string())),
    idempotencyKey: v.optional(v.string()),
    requestDigest: v.optional(v.string()),
    acceptanceRequestId: v.optional(v.string()),
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    claimExpiresAt: v.optional(v.number()),
    publishedAt: v.optional(v.number()),
    routing: v.optional(v.object({
      offeredRecipientCount: v.number(),
      offlineRecipientCount: v.number(),
    })),
    failure: v.optional(v.object({
      at: v.number(),
      reason: v.string(),
      code: v.optional(relayErrorCode),
      status: v.optional(v.number()),
    })),
  })
    .index("by_project_and_intent", ["projectId", "idempotencyKey"])
    .index("by_notification", ["notificationId"])
    .index("by_acceptance_reference", ["acceptanceRequestId"])
    .index("by_next_attempt", ["nextAttemptAt"]),

  members: defineTable({
    projectId: v.id("projects"),
    developerUserId: v.string(),
    lastNotificationAt: v.optional(v.number()),
  })
    .index("by_last_notification", ["lastNotificationAt"])
    .index("by_project_and_recipient", ["projectId", "developerUserId"])
    .index("by_projectId", ["projectId"]),

  recipientSessions: defineTable({
    projectId: v.id("projects"),
    developerUserId: v.string(),
    tokenDigest: v.string(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_digest", ["tokenDigest"])
    .index("by_project", ["projectId"]),

  notificationMembers: defineTable({
    notificationId: v.id("notifications"),
    memberId: v.id("members"),
    projectId: v.optional(v.id("projects")),
    quarantineReason: v.optional(v.union(v.literal("missing_reference"), v.literal("project_mismatch"))),
  })
    .index("by_notification", ["notificationId"])
    .index("by_notification_and_member", ["notificationId", "memberId"])
    .index("by_member", ["memberId"])
    .index("by_project", ["projectId"]),

  requestBudgets: defineTable({
    operation: requestOperation,
    projectId: v.optional(v.id("projects")),
    actor: v.string(),
    count: v.number(),
    resetAt: v.number(),
  })
    .index("by_scope", ["operation", "actor", "projectId"])
    .index("by_reset", ["resetAt"])
    .index("by_project", ["projectId"]),

  retentionProgress: defineTable({
    orphanCursor: v.union(v.string(), v.null()),
  }),

  notificationDismissalAudits: defineTable({
    projectId: v.id("projects"),
    memberId: v.id("members"),
    actorOwnerId: v.id("owners"),
    removedCount: v.number(),
  }).index("by_project", ["projectId"]),
})
