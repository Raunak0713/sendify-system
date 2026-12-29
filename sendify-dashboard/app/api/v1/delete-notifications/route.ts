import { NextRequest, NextResponse } from "next/server"
import { fetchMutation } from "convex/nextjs"
import { auth } from "@clerk/nextjs/server"
import { api } from "../../../../convex/_generated/api"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { deleteNotificationsApiSchema } from "../../../../lib/validations"
import type { Id } from "../../../../convex/_generated/dataModel"

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
    }

    // Rate limit
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
    const rateLimitKey = userId || `ip:${ip}`
    const { allowed, resetInSeconds } = checkRateLimit(rateLimitKey, 30, 60_000)
    if (!allowed) {
      return NextResponse.json(
        { success: false, error: `Rate limit exceeded. Try again in ${resetInSeconds}s.` },
        { status: 429, headers: { "Retry-After": String(resetInSeconds) } },
      )
    }

    const body = await req.json()
    const parsed = deleteNotificationsApiSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      )
    }
    const { notificationId, developerUserId } = parsed.data

    await fetchMutation(api.notification.deleteNotificationForMember, {
      notificationId: notificationId as Id<"notifications">,
      developerUserId,
    })

    return NextResponse.json({ success: true, message: "Notification deleted successfully" }, { status: 200 })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal server error"
    return NextResponse.json({ success: false, message }, { status: 500 })
  }
}
