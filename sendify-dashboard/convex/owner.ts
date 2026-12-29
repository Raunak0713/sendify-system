import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { getAuthenticatedOwner } from "./ownerIdentity"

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

    const { _id, maxProjects, totalCredits, remainingCredits, notificationSent, totalPurchasedNotifications } = owner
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

export const addPurchasedNotifications = mutation({
  args: {
    ownerId: v.id("owners"),
    notifications: v.number(),
    paymentId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = await ctx.db.get(args.ownerId)
    if (!owner) throw new Error("Owner not found")

    // Idempotency: if this payment was already processed, skip
    if (args.paymentId && owner.razorpayPaymentId === args.paymentId) {
      console.info(`[PURCHASE] Duplicate webhook skipped for payment ${args.paymentId}`)
      return { skipped: true }
    }

    const currentPurchased = owner.totalPurchasedNotifications ?? 0

    await ctx.db.patch(args.ownerId, {
      totalPurchasedNotifications: currentPurchased + args.notifications,
      ...(args.paymentId ? { razorpayPaymentId: args.paymentId } : {}),
    })

    console.info(`[PURCHASE] Added ${args.notifications} notifications to owner ${args.ownerId}`)

    return { skipped: false, totalPurchased: currentPurchased + args.notifications }
  },
})
