import { randomUUID } from "node:crypto"
import { type NextRequest, NextResponse } from "next/server"
import { fetchMutation } from "convex/nextjs"
import { z } from "zod"
import { api } from "../../../../convex/_generated/api"
import { rejectCrossOriginDashboardRequest } from "../../../../lib/browser-api-policy"
import { getDashboardConvexSession } from "../../../../lib/convex-auth"
import { checkRouteIngress, rateLimitErrorResponse } from "../../../../lib/route-rate-limit"
import { isBillingEnabled } from "../../../../lib/billing-config"
import { apiFailure, withLogging } from "../../../../lib/api-logger"

const ordersEndpoint = "https://api.razorpay.com/v1/orders"
const orderInput = z.strictObject({
  idempotencyKey: z.uuid(),
  quote: z.union([
    z.strictObject({ packId: z.string().min(1).max(32) }),
    z.strictObject({ amountPaise: z.number().int().min(1_000).max(10_000_000) }),
  ]),
})
const providerOrder = z.object({
  id: z.string().regex(/^order_[a-zA-Z0-9]+$/),
  receipt: z.string(),
  amount: z.number().int(),
  currency: z.string(),
})
const orderCollection = z.object({ items: z.array(providerOrder) })

function fetchFromProvider(url: string, init: RequestInit) {
  return fetch(url, { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5_000) })
}

async function recoverProviderOrder(receipt: string, authorization: string) {
  const query = new URLSearchParams({ receipt, count: "2" })
  const response = await fetchFromProvider(`${ordersEndpoint}?${query}`, { headers: { Authorization: authorization } })
  if (!response.ok) throw new Error("Provider order lookup failed")

  const { items } = orderCollection.parse(await response.json())
  const matches = items.filter((item) => item.receipt === receipt)
  if (matches.length > 1) throw new Error("Provider receipt matches multiple orders")
  return matches[0]
}

export async function POST(req: NextRequest) {
  const crossOrigin = rejectCrossOriginDashboardRequest(req)
  if (crossOrigin) return crossOrigin

  const ingress = checkRouteIngress("create-order")
  if (ingress) return ingress

  if (!isBillingEnabled()) return apiFailure("create-order", "BILLING_DISABLED", "Billing is disabled", 503)

  try {
    return await withLogging("POST /api/v1/create-order", async () => {
      const session = await getDashboardConvexSession()
      if (!session) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })

      const input = orderInput.safeParse(await req.json().catch(() => null))
      if (!input.success) {
        return NextResponse.json({ success: false, error: "Invalid quote or checkout request ID" }, { status: 400 })
      }

      const admitted = await fetchMutation(api.requestLimits.consumeBillingBudget, {
        operation: "CREATE_ORDER",
      }, { token: session.token })
      if (!admitted) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })

      const keyId = process.env.RAZORPAY_KEY_ID
      const keySecret = process.env.RAZORPAY_KEY_SECRET
      const fulfillmentToken = process.env.BILLING_FULFILLMENT_TOKEN
      if (!keyId || !keySecret || !fulfillmentToken) {
        return apiFailure("create-order", "BILLING_UNAVAILABLE", "Billing is unavailable", 503)
      }

      const options = { token: session.token }
      const reserved = await fetchMutation(api.billing.reserveOrder, {
        ...input.data,
        fulfillmentToken,
        receipt: `sf_${randomUUID().replaceAll("-", "")}`,
      }, options)
      if (reserved.status === "owner_missing") {
        return NextResponse.json({ success: false, error: "Owner not found" }, { status: 404 })
      }
      if (reserved.status === "conflict") {
        return NextResponse.json({ success: false, error: "This checkout request already has a different quote" }, { status: 409 })
      }
      if (reserved.status === "invalid_quote") {
        return NextResponse.json({ success: false, error: "Invalid billing quote" }, { status: 400 })
      }

      let orderId = reserved.providerOrderId
      if (!orderId) {
        const authorization = "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64")
        const { amount, currency, receipt } = reserved
        try {
          // Razorpay receipts are unique. Reconcile a prior uncertain create before posting again.
          let order = reserved.reused ? await recoverProviderOrder(receipt, authorization) : undefined
          if (!order) {
            const response = await fetchFromProvider(ordersEndpoint, {
              method: "POST",
              headers: { Authorization: authorization, "Content-Type": "application/json" },
              body: JSON.stringify({ amount, currency, receipt, partial_payment: false }),
            })
            order = response.ok
              ? providerOrder.parse(await response.json())
              : await recoverProviderOrder(receipt, authorization)
          }
          if (!order || order.amount !== amount || order.currency !== currency || order.receipt !== receipt) {
            return apiFailure("create-order", "PROVIDER_ORDER_UNCONFIRMED", "Payment provider order could not be confirmed", 502)
          }
          const saved = await fetchMutation(api.billing.attachProviderOrder, {
            fulfillmentToken,
            id: reserved.id,
            providerOrderId: order.id,
            amount: order.amount,
            currency: order.currency,
            receipt: order.receipt,
          }, options)
          if (!saved) {
            return apiFailure("create-order", "PROVIDER_ORDER_SAVE_FAILED", "Payment provider order could not be saved", 502)
          }
          orderId = order.id
        } catch {
          return apiFailure("create-order", "PROVIDER_ORDER_UNCONFIRMED", "Payment provider order could not be confirmed", 502)
        }
      }

      return NextResponse.json({
        success: true,
        orderId,
        reference: reserved.receipt,
        amount: reserved.amount,
        currency: reserved.currency,
        notifications: reserved.notifications,
        keyId,
      })
    })
  } catch (error) {
    return rateLimitErrorResponse(error) ?? apiFailure("create-order", "ORDER_CREATION_FAILED", "Internal server error", 500)
  }
}
