import { type NextRequest, NextResponse } from "next/server"
import { fetchAction } from "convex/nextjs"
import { api } from "../../../../convex/_generated/api"
import { isBillingEnabled } from "../../../../lib/billing-config"
import { apiFailure, withLogging } from "../../../../lib/api-logger"
import {
  razorpayWebhook,
  readRazorpayWebhookPayment,
  verifyRazorpaySignature,
} from "../../../../lib/razorpay-payment"

const paymentEvents = new Set(["payment.authorized", "payment.captured", "payment.failed", "refund.processed"])

export async function POST(req: NextRequest) {

  if (!isBillingEnabled()) return apiFailure("webhook", "BILLING_DISABLED", "Billing is disabled", 503)
  try {
    return await withLogging("POST /api/v1/webhook", async () => {
      const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET
      if (!webhookSecret) {
        return apiFailure("webhook", "BILLING_WEBHOOK_UNAVAILABLE", "Webhook unavailable", 503)
      }

      const rawBody = Buffer.from(await req.arrayBuffer())
      if (!verifyRazorpaySignature(rawBody, req.headers.get("x-razorpay-signature"), webhookSecret)) {
        return NextResponse.json({ success: false, error: "Invalid signature" }, { status: 401 })
      }

      let body: unknown
      try {
        body = JSON.parse(rawBody.toString("utf8"))
      } catch {
        return NextResponse.json({ success: false, error: "Invalid webhook payload" }, { status: 400 })
      }

      const webhook = razorpayWebhook.safeParse(body)
      if (!webhook.success) {
        return NextResponse.json({ success: false, error: "Invalid webhook payload" }, { status: 400 })
      }

      if (!paymentEvents.has(webhook.data.event)) {
        return NextResponse.json({ success: true })
      }

      const payment = readRazorpayWebhookPayment(webhook.data)
      const eventId = req.headers.get("x-razorpay-event-id")
      if (!payment || !eventId || eventId.length > 256) {
        return NextResponse.json({ success: false, error: "Invalid webhook payload" }, { status: 400 })
      }

      if (!payment.order_id) {
        return NextResponse.json({ success: true })
      }

      const fulfillmentToken = process.env.BILLING_FULFILLMENT_TOKEN
      if (!fulfillmentToken) {
        return apiFailure("webhook", "BILLING_WEBHOOK_UNAVAILABLE", "Webhook unavailable", 503)
      }

      const result = await fetchAction(api.billing.applyProviderSignal, {
        fulfillmentToken,
        eventId,
        providerOrderId: payment.order_id,
        providerPaymentId: payment.id,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        amountRefunded: payment.amount_refunded,
      }).catch(() => null)
      if (!result) {
        return apiFailure("webhook", "BILLING_WEBHOOK_UNAVAILABLE", "Webhook unavailable", 503)
      }

      return NextResponse.json({ success: true })
    })
  } catch {
    return apiFailure("webhook", "BILLING_WEBHOOK_FAILED", "Internal server error", 500)
  }
}
