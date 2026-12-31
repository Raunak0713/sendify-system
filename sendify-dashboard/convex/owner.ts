import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { getAuthenticatedOwner } from "./ownerIdentity"
import { getNotificationBalance } from "../lib/notification-balance"

export const checkExisting = query({
  args: {},
  returns: v.union(
    v.object({
      _id: v.id("owners"),
      maxProjects: v.number(),
      totalCredits: v.number(),
      remainingCredits: v.number(),
      notificationSent: v.number(),
      totalPurchasedNotifications: v.optional(v.number()),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const owner = await getAuthenticatedOwner(ctx)
    if (!owner) return null

    const { _id, maxProjects, totalCredits, notificationSent, totalPurchasedNotifications } = owner
    const { freeCreditsRemaining: remainingCredits } = getNotificationBalance(owner)
    return { _id, maxProjects, totalCredits, remainingCredits, notificationSent, totalPurchasedNotifications }
  },
})

export const createOwner = mutation({
  args: {
    name: v.string(),
    email: v.string(),
    profileImg: v.string(),
  },
  returns: v.id("owners"),
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) throw new Error("Not authenticated")

    const existing = await getAuthenticatedOwner(ctx)
    if (existing) return existing._id

    return ctx.db.insert("owners", {
      email: args.email,
      name: args.name,
      profileImg: args.profileImg,
      clerkId: identity.subject,
      maxProjects: 3,
      notificationSent: 0,
      totalCredits: 5,
      remainingCredits: 5,
      totalNotifications: 500,
    })
  },
})
