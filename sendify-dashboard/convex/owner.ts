/**
 * Resolve the Clerk user ID from the auth context or an explicit fallback.
 *
 * Client-side Convex hooks (useQuery / useMutation) provide ctx.auth automatically.
 * Server-side fetchQuery / fetchMutation run as the system user, so we accept an
 * explicit `clerkId` arg as a fallback for those callers.
 */
async function resolveClerkId(ctx: any, explicitClerkId?: string): Promise<string | null> {
  const fromAuth = (await ctx.auth.getUserIdentity())?.subject
  return fromAuth || explicitClerkId || null
}

import { v } from "convex/values"
import { mutation, query } from "./_generated/server"

export const checkExisting = query({
  args: {
    clerkId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await resolveClerkId(ctx, args.clerkId)
    if (!identity) return null
    const user = await ctx.db
      .query("owners")
      .filter((q: any) => q.eq(q.field("clerkId"), identity))
      .first()
    return user || null
  },
})

export const createOwner = mutation({
  args: {
    name: v.string(),
    email: v.string(),
    profileImg: v.string(),
    clerkId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await resolveClerkId(ctx, args.clerkId)
    if (!identity) throw new Error("Not authenticated")

    // Prevent duplicate owner records
    const existing = await ctx.db
      .query("owners")
      .filter((q: any) => q.eq(q.field("clerkId"), identity))
      .first()
    if (existing) throw new Error("Owner already exists")

    const userId = await ctx.db.insert("owners", {
      email: args.email,
      name: args.name,
      profileImg: args.profileImg,
      clerkId: identity,
      maxProjects: 3,
      notificationSent: 0,
      totalCredits: 5,
      remainingCredits: 5,
      totalNotifications: 500,
    })
    return userId
  },
})

export const getOwnerByClerkId = query({
  args: {
    clerkId: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("owners")
      .filter((q: any) => q.eq(q.field("clerkId"), args.clerkId))
      .first()
    return user || null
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
