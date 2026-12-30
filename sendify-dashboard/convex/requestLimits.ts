import { ConvexError, v } from "convex/values"
import { RATE_LIMITS } from "../lib/constants"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { internalMutation, mutation, type MutationCtx } from "./_generated/server"
import { billingOperation, type requestOperation } from "./requestLimitFields"

export async function consumeBudget(
  ctx: MutationCtx,
  operation: typeof requestOperation.type,
  actor: string,
  projectId?: Id<"projects">,
): Promise<number | null> {
  const now = Date.now()
  const budget = await ctx.db.query("requestBudgets")
    .withIndex("by_scope", (q) => q.eq("operation", operation).eq("actor", actor).eq("projectId", projectId))
    .unique()
  const { max, windowMs } = RATE_LIMITS[operation]
  const active = budget !== null && budget.resetAt > now
  if (active && budget.count >= max) {
    return Math.ceil((budget.resetAt - now) / 1_000)
  }

  const update = active ? { count: budget.count + 1, resetAt: budget.resetAt } : { count: 1, resetAt: now + windowMs }
  if (budget) await ctx.db.patch(budget._id, update)
  else await ctx.db.insert("requestBudgets", { operation, actor, projectId, ...update })
  return null
}

export function enforceBudget(retryAfterSeconds: number | null) {
  if (retryAfterSeconds !== null) throw new ConvexError({ code: "RATE_LIMIT", retryAfterSeconds })
}

export const consumeBillingBudget = mutation({
  args: { operation: billingOperation },
  returns: v.boolean(),
  handler: async (ctx, { operation }) => {
    const identity = await ctx.auth.getUserIdentity()
    if (!identity) return false
    enforceBudget(await consumeBudget(ctx, operation, identity.subject))
    return true
  },
})

export const deleteExpired = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const expired = await ctx.db.query("requestBudgets")
      .withIndex("by_reset", (q) => q.lte("resetAt", Date.now()))
      .take(500)
    for (const budget of expired) await ctx.db.delete(budget._id)
    if (expired.length === 500) await ctx.scheduler.runAfter(0, internal.requestLimits.deleteExpired, {})
    return null
  },
})
