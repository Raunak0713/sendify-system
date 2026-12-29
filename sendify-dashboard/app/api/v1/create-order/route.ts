import { type NextRequest, NextResponse } from "next/server"
import { getDashboardConvexSession } from "../../../../lib/convex-auth"
import { fetchQuery } from "convex/nextjs"
import { api } from "../../../../convex/_generated/api"
import { NOTIFICATION_PACKS, calculateNotifications } from "../../../../lib/constants"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { withLogging } from "../../../../lib/api-logger"

export async function POST(req: NextRequest) {
  try {
    return withLogging("POST /api/v1/create-order", async () => {
      // Auth
      const session = await getDashboardConvexSession()
      if (!session) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
      }

      // Rate limit
      const rateCheck = checkRateLimit(`create-order:${session.userId}`, 10, 60_000)
      if (!rateCheck.allowed) {
        return NextResponse.json(
          { success: false, error: "Too many requests. Try again later." },
          { status: 429, headers: { "Retry-After": String(rateCheck.resetInSeconds) } },
        )
      }

      const body = await req.json()
      const amountPaise = body.amount as number
      const notifications = body.notifications as number

      if (!amountPaise || !notifications || amountPaise < 1000 || notifications < 100) {
        return NextResponse.json({ success: false, error: "Invalid amount or notification count" }, { status: 400 })
      }

      // Validate: check pack match or custom amount consistency
      const pack = NOTIFICATION_PACKS.find((p) => p.amountPaise === amountPaise && p.notifications === notifications)
      if (!pack) {
        // Custom amount: verify notifications match the formula
        const expectedNotifs = calculateNotifications(amountPaise / 100)
        const diff = Math.abs(expectedNotifs - notifications)
        if (diff > 5) {
          return NextResponse.json(
            { success: false, error: "Amount and notification count don't match" },
            { status: 400 },
          )
        }
      }

      // Look up owner
      const owner = await fetchQuery(api.owner.checkExisting, {}, { token: session.token })
      if (!owner) {
        return NextResponse.json({ success: false, error: "Owner not found" }, { status: 404 })
      }

      // Create Razorpay order
      const keyId = process.env.RAZORPAY_KEY_ID!
      const keySecret = process.env.RAZORPAY_KEY_SECRET!
      const receipt = `rcpt_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`

      const razorpayRes = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          Authorization: "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: "INR",
          receipt,
          notes: {
            ownerId: owner._id,
            notifications: String(notifications),
          },
        }),
      })

      if (!razorpayRes.ok) {
        const errorBody = await razorpayRes.text()
        console.error("[CREATE-ORDER] Razorpay error:", razorpayRes.status, errorBody)
        return NextResponse.json({ success: false, error: "Payment provider error" }, { status: 502 })
      }

      const order = await razorpayRes.json()

      return NextResponse.json({
        success: true,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId,
      })
    })
  } catch (error) {
    console.error("[CREATE-ORDER] Unexpected error:", error)
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 })
  }
}
