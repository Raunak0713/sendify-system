import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { getAuthenticatedOwner } from "./ownerIdentity"
import { calculateNotifications, NOTIFICATION_PACKS } from "../lib/constants"

const quoteInput = v.union(v.object({ packId: v.string() }), v.object({ amountPaise: v.number() }))
const quoteVersion = 1

async function requireFulfillmentToken(fulfillmentToken: string) {
  const expected = process.env.BILLING_FULFILLMENT_TOKEN
  if (!expected) throw new Error("Billing service is unavailable")

  const digest = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))
  const [actual, wanted] = await Promise.all([digest(fulfillmentToken), digest(expected)])
  let difference = 0
  for (let index = 0; index < wanted.length; index++) {
    difference |= actual[index]! ^ wanted[index]!
  }
  if (difference !== 0) throw new Error("Unauthorized billing service")
}

export const reserveOrder = mutation({
  args: {
    fulfillmentToken: v.string(),
    idempotencyKey: v.string(),
    quote: quoteInput,
    receipt: v.string(),
  },
  handler: async (ctx, { fulfillmentToken, idempotencyKey, quote, receipt }) => {
    await requireFulfillmentToken(fulfillmentToken)
    const owner = await getAuthenticatedOwner(ctx)
    if (!owner) return { status: "owner_missing" } as const

    const existing = await ctx.db
      .query("billingOrders")
      .withIndex("by_owner_and_intent", (q) => q.eq("ownerId", owner._id).eq("idempotencyKey", idempotencyKey))
      .unique()
    if (existing) {
      const sameQuote = "packId" in existing.quote
        ? "packId" in quote && existing.quote.packId === quote.packId
        : "amountPaise" in quote && existing.quote.amountPaise === quote.amountPaise
      if (!sameQuote) return { status: "conflict" } as const

      return {
        status: "reserved",
        id: existing._id,
        receipt: existing.receipt,
        amount: existing.amount,
        notifications: existing.notifications,
        currency: existing.currency,
        providerOrderId: existing.providerOrderId,
        reused: true,
      } as const
    }

    const pack = "packId" in quote ? NOTIFICATION_PACKS.find((item) => item.id === quote.packId) : null
    const amount = "amountPaise" in quote ? quote.amountPaise : pack?.amountPaise
    if (amount === undefined || !Number.isSafeInteger(amount) || amount < 1_000 || amount > 10_000_000) {
      return { status: "invalid_quote" } as const
    }

    const notifications = pack?.notifications ?? calculateNotifications(amount / 100)
    const currency = "INR"
    const id = await ctx.db.insert("billingOrders", {
      ownerId: owner._id,
      idempotencyKey,
      quoteVersion,
      quote,
      amount,
      currency,
      notifications,
      receipt,
    })
    return { status: "reserved", id, receipt, amount, notifications, currency, reused: false } as const
  },
})

export const attachProviderOrder = mutation({
  args: {
    fulfillmentToken: v.string(),
    id: v.id("billingOrders"),
    providerOrderId: v.string(),
    receipt: v.string(),
    amount: v.number(),
    currency: v.string(),
  },
  handler: async (ctx, { fulfillmentToken, id, providerOrderId, receipt, amount, currency }) => {
    await requireFulfillmentToken(fulfillmentToken)
    const owner = await getAuthenticatedOwner(ctx)
    const order = await ctx.db.get(id)
    if (!owner || !order || order.ownerId !== owner._id) return false
    if (order.receipt !== receipt || order.amount !== amount || order.currency !== currency) return false
    if (order.providerOrderId) return order.providerOrderId === providerOrderId

    const linked = await ctx.db
      .query("billingOrders")
      .withIndex("by_provider_order", (q) => q.eq("providerOrderId", providerOrderId))
      .unique()
    if (linked) return false

    await ctx.db.patch(order._id, { providerOrderId })
    return true
  },
})

export const getOrder = query({
  args: { providerOrderId: v.string() },
  handler: async (ctx, { providerOrderId }) => {
    const owner = await getAuthenticatedOwner(ctx)
    if (!owner) return null

    const order = await ctx.db
      .query("billingOrders")
      .withIndex("by_provider_order", (q) => q.eq("providerOrderId", providerOrderId))
      .unique()
    if (!order || order.ownerId !== owner._id) return null

    return { providerOrderId, ownerId: order.ownerId, amount: order.amount, currency: order.currency }
  },
})
