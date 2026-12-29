import { type NextRequest, NextResponse } from "next/server"
import { createHmac, timingSafeEqual } from "crypto"
import { fetchMutation } from "convex/nextjs"
import { api } from "../../../../convex/_generated/api"
import { withLogging } from "../../../../lib/api-logger"

/**
 * Verify Razorpay webhook HMAC-SHA256 signature.
 * The signature is computed over the raw request body using the webhook secret.
 */
function verifyWebhookSignature(rawBody: string, signature: string, secret: string): boolean {
  try {
    const expected = createHmac("sha256", secret).update(rawBody).digest("hex")
    // Use timing-safe comparison to prevent timing attacks
    const expectedBuf = Buffer.from(expected)
    const signatureBuf = Buffer.from(signature)
    if (expectedBuf.length !== signatureBuf.length) return false
    return timingSafeEqual(expectedBuf, signatureBuf)
  } catch {
    return false
  }
}

export async function POST(req: NextRequest) {
  try {
    return withLogging("POST /api/v1/webhook", async () => {
      // Read raw body for signature verification
      const rawBody = await req.text()

      // Verify signature
      const signature = req.headers.get("x-razorpay-signature") || ""
      const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET!

      if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) {
        console.warn("[WEBHOOK] Invalid signature received")
        return NextResponse.json({ success: false, error: "Invalid signature" }, { status: 401 })
      }

      // Parse body after signature verification
      const body = JSON.parse(rawBody)
      const { event } = body

      // We only care about payment.authorized
      if (event !== "payment.authorized") {
        // Acknowledge other events silently
        return NextResponse.json({ success: true, event_ignored: event })
      }

      const payment = body.payload?.payment?.entity
      if (!payment) {
        console.warn("[WEBHOOK] payment.authorized event missing payment entity")
        return NextResponse.json({ success: false, error: "Invalid payload" }, { status: 400 })
      }

      const ownerId = payment.notes?.ownerId
      const notificationsRaw = payment.notes?.notifications
      const paymentId = payment.id

      if (!ownerId || !notificationsRaw) {
        console.warn("[WEBHOOK] Missing ownerId or notifications in payment notes", { paymentId })
        return NextResponse.json({ success: false, error: "Missing owner data in payment notes" }, { status: 400 })
      }

      const notifications = Number.parseInt(notificationsRaw, 10)
      if (Number.isNaN(notifications) || notifications <= 0) {
        return NextResponse.json({ success: false, error: "Invalid notifications value" }, { status: 400 })
      }

      // Add purchased notifications (idempotent via razorpayPaymentId check)
      const result = await fetchMutation(api.owner.addPurchasedNotifications, {
        ownerId: ownerId as any,
        notifications,
        paymentId,
      })

      if (result.skipped) {
        console.info(`[WEBHOOK] Duplicate payment ${paymentId} — skipped`)
      } else {
        console.info(`[WEBHOOK] Added ${notifications} notifications for owner ${ownerId} (payment: ${paymentId})`)
      }

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    console.error("[WEBHOOK] Error:", error)
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 })
  }
}
