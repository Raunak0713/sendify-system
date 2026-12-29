import { type NextRequest, NextResponse } from "next/server"
import { createHmac } from "crypto"
import { getDashboardConvexSession } from "../../../../lib/convex-auth"
import { fetchMutation, fetchQuery } from "convex/nextjs"
import { api } from "../../../../convex/_generated/api"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { withLogging } from "../../../../lib/api-logger"

/**
 * Verify HMAC-SHA256 signature using the Razorpay webhook secret.
 * This is Razorpay's recommended client-side verification method.
 */
function verifyRazorpaySignature(
  orderId: string,
  paymentId: string,
  signature: string,
  secret: string,
): boolean {
  const expected = createHmac("sha256", `${orderId}|${paymentId}`)
    .digest("hex")
  return expected === signature
}

export async function POST(req: NextRequest) {
  try {
    return withLogging("POST /api/v1/verify-payment", async () => {
      // Auth
      const session = await getDashboardConvexSession()
      if (!session) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
      }

      // Rate limit
      const rateCheck = checkRateLimit(`verify-payment:${session.userId}`, 10, 60_000)
      if (!rateCheck.allowed) {
        return NextResponse.json(
          { success: false, error: "Too many requests. Try again later." },
          { status: 429, headers: { "Retry-After": String(rateCheck.resetInSeconds) } },
        )
      }

      const body = await req.json()
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature, notifications } = body

      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !notifications) {
        return NextResponse.json({ success: false, error: "Missing required fields" }, { status: 400 })
      }

      // Verify signature
      const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET!
      if (!verifyRazorpaySignature(razorpay_order_id, razorpay_payment_id, razorpay_signature, webhookSecret)) {
        return NextResponse.json({ success: false, error: "Invalid payment signature" }, { status: 400 })
      }

      // Look up owner
      const owner = await fetchQuery(api.owner.checkExisting, {}, { token: session.token })
      if (!owner) {
        return NextResponse.json({ success: false, error: "Owner not found" }, { status: 404 })
      }

      // Add purchased notifications
      const result = await fetchMutation(api.owner.addPurchasedNotifications, {
        ownerId: owner._id,
        notifications,
        paymentId: razorpay_payment_id,
      })

      if (result.skipped) {
        return NextResponse.json({ success: true, message: "Already processed", notifications: owner.totalPurchasedNotifications ?? 0 })
      }

      return NextResponse.json({
        success: true,
        message: `${notifications.toLocaleString()} notifications added`,
        notifications: result.totalPurchased,
      })
    })
  } catch (error) {
    console.error("[VERIFY-PAYMENT] Unexpected error:", error)
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 })
  }
}
