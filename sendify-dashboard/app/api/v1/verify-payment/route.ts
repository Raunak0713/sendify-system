import { type NextRequest, NextResponse } from "next/server"
import { rejectCrossOriginDashboardRequest } from "../../../../lib/browser-api-policy"
import { getDashboardConvexSession } from "../../../../lib/convex-auth"
import { fetchAction, fetchMutation, fetchQuery } from "convex/nextjs"
import { api } from "../../../../convex/_generated/api"
import { checkRouteIngress, rateLimitErrorResponse } from "../../../../lib/route-rate-limit"
import { isBillingEnabled } from "../../../../lib/billing-config"
import { apiFailure, withLogging } from "../../../../lib/api-logger"
import {
  fetchRazorpayPayment,
  razorpayCheckoutCallback,
  verifyRazorpaySignature,
} from "../../../../lib/razorpay-payment"

function pendingPayment() {
  return NextResponse.json({
    success: false,
    status: "pending",
    message: "Payment is awaiting capture.",
  }, { status: 202 })
}

export async function POST(req: NextRequest) {
  const crossOrigin = rejectCrossOriginDashboardRequest(req)
  if (crossOrigin) return crossOrigin

  const ingress = checkRouteIngress("verify-payment")
  if (ingress) return ingress

  if (!isBillingEnabled()) return apiFailure("verify-payment", "BILLING_DISABLED", "Billing is disabled", 503)

  try {
    return await withLogging("POST /api/v1/verify-payment", async () => {
      const session = await getDashboardConvexSession()
      if (!session) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
      }

      const callback = razorpayCheckoutCallback.safeParse(await req.json().catch(() => null))
      if (!callback.success) {
        return NextResponse.json({ success: false, error: "Invalid payment callback" }, { status: 400 })
      }

      const admitted = await fetchMutation(api.requestLimits.consumeBillingBudget, {
        operation: "VERIFY_PAYMENT",
      }, { token: session.token })
      if (!admitted) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })

      const keyId = process.env.RAZORPAY_KEY_ID
      const keySecret = process.env.RAZORPAY_KEY_SECRET
      const fulfillmentToken = process.env.BILLING_FULFILLMENT_TOKEN
      if (!keyId || !keySecret || !fulfillmentToken) {
        return apiFailure("verify-payment", "PAYMENT_VERIFICATION_UNAVAILABLE", "Payment verification unavailable", 503)
      }

      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = callback.data
      const order = await fetchQuery(api.billing.getOrder, { providerOrderId: razorpay_order_id }, { token: session.token })
      if (!order) {
        return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 })
      }

      if (!verifyRazorpaySignature(`${order.providerOrderId}|${razorpay_payment_id}`, razorpay_signature, keySecret)) {
        return NextResponse.json({ success: false, error: "Invalid payment signature" }, { status: 400 })
      }

      const payment = await fetchRazorpayPayment(razorpay_payment_id, keyId, keySecret).catch(() => null)
      if (!payment) {
        return apiFailure("verify-payment", "PROVIDER_PAYMENT_UNAVAILABLE", "Payment status temporarily unavailable", 502)
      }

      if (
        payment.id !== razorpay_payment_id ||
        payment.order_id !== order.providerOrderId ||
        payment.amount !== order.amount ||
        payment.currency !== order.currency ||
        (payment.status === "captured" && !payment.captured)
      ) {
        return NextResponse.json({ success: false, error: "Payment does not match the order" }, { status: 409 })
      }

      if (payment.status === "created") return pendingPayment()

      const result = await fetchAction(api.billing.applyProviderSignal, {
        fulfillmentToken,
        expectedOwnerId: order.ownerId,
        providerOrderId: order.providerOrderId,
        providerPaymentId: payment.id,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        amountRefunded: payment.amount_refunded,
      }).catch(() => null)
      if (!result) {
        return apiFailure("verify-payment", "PAYMENT_VERIFICATION_UNAVAILABLE", "Payment verification unavailable", 503)
      }

      switch (result.outcome) {
        case "credited":
          return NextResponse.json({
            success: true,
            status: "credited",
            notificationsAdded: result.creditedNotifications,
            notifications: result.totalPurchasedNotifications,
          })
        case "duplicate":
          return NextResponse.json({
            success: true,
            status: "already_processed",
            notifications: result.totalPurchasedNotifications,
          })
        case "pending":
          return pendingPayment()
        case "refunded":
          return NextResponse.json({ success: false, status: "refunded", error: "Payment was refunded" }, { status: 409 })
        case "failed":
          return NextResponse.json({ success: false, status: "failed", error: "Payment failed" }, { status: 409 })
        default:
          return NextResponse.json({ success: false, error: "Payment does not match the order" }, { status: 409 })
      }
    })
  } catch (error) {
    return rateLimitErrorResponse(error) ?? apiFailure("verify-payment", "PAYMENT_VERIFICATION_FAILED", "Internal server error", 500)
  }
}
