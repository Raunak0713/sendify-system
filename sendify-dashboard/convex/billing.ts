import { v } from "convex/values"
import { paginationOptsValidator } from "convex/server"
import { action, internalMutation, mutation, query, type QueryCtx } from "./_generated/server"
import { internal } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import { getAuthenticatedOwner } from "./ownerIdentity"
import { calculateNotifications, NOTIFICATION_PACKS } from "../lib/constants"

const quoteInput = v.union(v.object({ packId: v.string() }), v.object({ amountPaise: v.number() }))
const quoteVersion = 1
const purchasePageSize = 15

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

function notificationsAfterRefund(order: Doc<"billingOrders">, refundedAmount: number) {
  return Math.floor(order.notifications * (order.amount - refundedAmount) / order.amount)
}

async function getPurchaseStatus(ctx: QueryCtx, order: Doc<"billingOrders">) {
  const { settledPaymentId } = order
  if (settledPaymentId) {
    const payment = await ctx.db.query("billingPayments")
      .withIndex("by_provider_payment", (q) => q.eq("providerPaymentId", settledPaymentId))
      .unique()
    if (payment?.status === "captured") {
      const status = payment.refundedAmount > 0 ? "partially_refunded" : "credited"
      return { status, creditedNotifications: notificationsAfterRefund(order, payment.refundedAmount) } as const
    }
    if (payment?.status === "refunded") return { status: "refunded" } as const
  }

  const findAttempt = (status: "authorized" | "failed" | "refunded") =>
    ctx.db.query("billingPayments")
      .withIndex("by_order_and_status", (q) => q.eq("orderId", order._id).eq("status", status))
      .order("desc")
      .first()

  if (await findAttempt("authorized")) return { status: "pending" } as const
  const [failed, refunded] = await Promise.all([findAttempt("failed"), findAttempt("refunded")])
  if (refunded && (!failed || refunded._creationTime > failed._creationTime)) return { status: "refunded" } as const
  return { status: failed ? "failed" : "started" } as const
}

export const getPurchaseHistory = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const owner = await getAuthenticatedOwner(ctx)
    if (!owner) return { page: [], continueCursor: "", isDone: true }

    const result = await ctx.db.query("billingOrders")
      .withIndex("by_owner", (q) => q.eq("ownerId", owner._id))
      .order("desc")
      .paginate({
        ...paginationOpts,
        numItems: Number.isFinite(paginationOpts.numItems)
          ? Math.max(1, Math.min(purchasePageSize, Math.floor(paginationOpts.numItems)))
          : purchasePageSize,
      })

    const page = await Promise.all(result.page.map(async (order) => ({
      reference: order.receipt,
      amountPaise: order.amount,
      currency: order.currency,
      notifications: order.notifications,
      createdAt: order._creationTime,
      ...await getPurchaseStatus(ctx, order),
    })))
    return { ...result, page }
  },
})

const paymentSignal = {
  expectedOwnerId: v.optional(v.id("owners")),
  providerOrderId: v.string(),
  providerPaymentId: v.string(),
  amount: v.number(),
  currency: v.string(),
  status: v.union(v.literal("authorized"), v.literal("captured"), v.literal("failed"), v.literal("refunded")),
  amountRefunded: v.optional(v.number()),
  eventId: v.optional(v.string()),
}

type FulfillmentOutcome = "pending" | "credited" | "refunded" | "duplicate" | "failed" | "mismatch" | "unknown"
type FulfillmentResult = {
  outcome: FulfillmentOutcome
  creditedNotifications?: number
  totalPurchasedNotifications?: number
}

export const applyProviderSignal = action({
  args: { ...paymentSignal, fulfillmentToken: v.string() },
  handler: async (ctx, { fulfillmentToken, ...signal }): Promise<FulfillmentResult> => {
    await requireFulfillmentToken(fulfillmentToken)
    return ctx.runMutation(internal.billing.fulfillOrder, signal)
  },
})

export const fulfillOrder = internalMutation({
  args: paymentSignal,
  handler: async (ctx, signal): Promise<FulfillmentResult> => {
    const order = await ctx.db
      .query("billingOrders")
      .withIndex("by_provider_order", (q) => q.eq("providerOrderId", signal.providerOrderId))
      .unique()
    if (!order) return { outcome: "unknown" }
    if (signal.expectedOwnerId && signal.expectedOwnerId !== order.ownerId) return { outcome: "mismatch" }

    const eventId = signal.eventId
    if (eventId) {
      const replay = await ctx.db
        .query("billingProviderEvents")
        .withIndex("by_provider_event", (q) => q.eq("providerEventId", eventId))
        .unique()
      if (replay) {
        const matches = replay.orderId === order._id && replay.providerPaymentId === signal.providerPaymentId
          && replay.status === signal.status
        return { outcome: matches ? "duplicate" : "mismatch" }
      }
    }

    const finish = async (outcome: FulfillmentOutcome, details?: Omit<FulfillmentResult, "outcome">) => {
      if (eventId) {
        await ctx.db.insert("billingProviderEvents", {
          providerEventId: eventId,
          orderId: order._id,
          providerPaymentId: signal.providerPaymentId,
          status: signal.status,
          outcome,
        })
      }
      return { outcome, ...details }
    }

    const observedRefund = signal.amountRefunded ?? 0
    if (signal.amount !== order.amount || signal.currency !== order.currency
      || !Number.isSafeInteger(observedRefund) || observedRefund < 0 || observedRefund > order.amount
      || (signal.status === "refunded" && observedRefund === 0)) {
      return finish("mismatch")
    }

    const payment = await ctx.db
      .query("billingPayments")
      .withIndex("by_provider_payment", (q) => q.eq("providerPaymentId", signal.providerPaymentId))
      .unique()
    if (payment && payment.orderId !== order._id) return finish("mismatch")

    const owner = await ctx.db.get(order.ownerId)
    if (!owner) return finish("mismatch")

    const alreadySettled = order.settledPaymentId === signal.providerPaymentId
    const balance = owner.totalPurchasedNotifications ?? 0
    const previousRefund = payment?.refundedAmount ?? 0
    const refundedAmount = signal.status === "authorized" || signal.status === "failed"
      ? previousRefund
      : Math.max(previousRefund, observedRefund)

    // Older authorization/failure snapshots cannot change a settled or refunded attempt.
    if (signal.status === "authorized" || signal.status === "failed") {
      if (alreadySettled || payment?.status === "refunded") {
        return finish(payment?.status === "refunded" ? "refunded" : "duplicate", { totalPurchasedNotifications: balance })
      }
      if (payment?.status === "failed") return finish("failed")
      if (payment) await ctx.db.patch(payment._id, { status: signal.status })
      else await ctx.db.insert("billingPayments", {
        orderId: order._id,
        providerPaymentId: signal.providerPaymentId,
        status: signal.status,
        refundedAmount,
      })
      return finish(signal.status === "authorized" ? "pending" : "failed")
    }

    if (signal.status === "captured" && order.settledPaymentId && !alreadySettled) return finish("mismatch")

    const status = refundedAmount === order.amount || (!alreadySettled && signal.status === "refunded")
      ? "refunded"
      : "captured"
    if (payment) {
      await ctx.db.patch(payment._id, { status, refundedAmount })
    } else {
      await ctx.db.insert("billingPayments", {
        orderId: order._id,
        providerPaymentId: signal.providerPaymentId,
        status,
        refundedAmount,
      })
    }

    // A checkout may see the first capture after a partial refund occurred. Credit only
    // the unrefunded portion, rounding down to whole notifications.
    const purchased = notificationsAfterRefund(order, refundedAmount)
    if (!alreadySettled) {
      if (signal.status === "refunded" || refundedAmount === order.amount) return finish("refunded")
      await ctx.db.patch(order._id, { settledPaymentId: signal.providerPaymentId })
      await ctx.db.patch(owner._id, { totalPurchasedNotifications: balance + purchased })
      await ctx.db.insert("billingLedger", {
        orderId: order._id,
        ownerId: owner._id,
        providerPaymentId: signal.providerPaymentId,
        providerEventId: signal.eventId,
        type: "capture",
        notifications: purchased,
        refundedAmount,
      })
      return finish("credited", { creditedNotifications: purchased, totalPurchasedNotifications: balance + purchased })
    }

    if (refundedAmount === previousRefund) {
      return finish(refundedAmount === order.amount ? "refunded" : "duplicate", { totalPurchasedNotifications: balance })
    }

    const previousPurchased = notificationsAfterRefund(order, previousRefund)
    const adjustment = purchased - previousPurchased
    await ctx.db.patch(owner._id, { totalPurchasedNotifications: balance + adjustment })
    await ctx.db.insert("billingLedger", {
      orderId: order._id,
      ownerId: owner._id,
      providerPaymentId: signal.providerPaymentId,
      providerEventId: signal.eventId,
      type: "refund",
      notifications: adjustment,
      refundedAmount,
    })
    return finish("refunded", { totalPurchasedNotifications: balance + adjustment })
  },
})
