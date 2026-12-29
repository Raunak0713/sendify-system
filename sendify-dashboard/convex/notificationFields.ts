import { v } from "convex/values"

export const notificationFields = v.object({
  _id: v.id("notifications"),
  _creationTime: v.number(),
  projectId: v.id("projects"),
  content: v.string(),
  buttonText: v.optional(v.string()),
  buttonUrl: v.optional(v.string()),
})
