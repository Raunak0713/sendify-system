import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"

export default defineSchema({
  owners: defineTable({
    clerkId: v.string(),
    // Accepted for existing rows. Onboarding clears them because the demo never reads a profile.
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    profileImg: v.optional(v.string()),
  }).index("by_clerk_id", ["clerkId"]),

  projects: defineTable({
    ownerId: v.id("owners"),
    name: v.string(),
    // Accepted for existing rows until the retired key cleanup has finished.
    APIKEY: v.optional(v.string()),
  }).index("by_owner", ["ownerId"]),

  demoSendQuotas: defineTable({
    ownerId: v.id("owners"),
    day: v.number(),
    recipientsSent: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_day", ["day"]),

  demoSendRequests: defineTable({
    projectId: v.id("projects"),
    idempotencyKey: v.string(),
    // The normalized request, used to tell a retry from a different send.
    request: v.string(),
    notificationId: v.id("notifications"),
  }).index("by_project_and_key", ["projectId", "idempotencyKey"]),

  notifications: defineTable({
    projectId: v.id("projects"),
    senderOwnerId: v.optional(v.id("owners")),
    content: v.string(),
    buttonText: v.optional(v.string()),
    buttonUrl: v.optional(v.string()),
  }),

  members: defineTable({
    projectId : v.id("projects"),
    developerUserId: v.string(),
  })
    .index("by_projectId", ["projectId"])
    .index("by_project_and_recipient", ["projectId", "developerUserId"]),

  notificationMembers: defineTable({
    notificationId: v.id("notifications"),
    memberId: v.id("members"),
    recipientSubject: v.optional(v.string()),
  })
    .index("by_notification", ["notificationId"])
    .index("by_member", ["memberId"])
})
