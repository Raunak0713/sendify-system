import { NextRequest, NextResponse } from "next/server"
import { fetchMutation } from "convex/nextjs"
import { api } from "../../../../convex/_generated/api"
import { apiFailure } from "../../../../lib/api-logger"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { recipientPreflight, recipientResponse } from "../../../../lib/browser-api-policy"
import { getRecipientBearerToken } from "../../../../lib/recipient-session"
import { deleteNotificationsApiSchema } from "../../../../lib/validations"
import type { Id } from "../../../../convex/_generated/dataModel"

export function OPTIONS(request: Request) {
  return recipientPreflight(request, ["Authorization", "Content-Type"])
}

export function POST(request: NextRequest) {
  return recipientResponse(request, () => handlePost(request))
}

async function handlePost(req: NextRequest) {
  const recipientSessionToken = getRecipientBearerToken(req)
  if (!recipientSessionToken) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
  const { allowed, resetInSeconds } = checkRateLimit(`recipient-dismiss:${ip}`, 30, 60_000)
  if (!allowed) {
    return NextResponse.json(
      { success: false, error: "Rate limit exceeded" },
      { status: 429, headers: { "Retry-After": String(resetInSeconds) } },
    )
  }

  const body = await req.json().catch(() => null)
  const parsed = deleteNotificationsApiSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid request" }, { status: 400 })
  }

  try {
    const result = await fetchMutation(api.notification.deleteNotificationForMember, {
      notificationId: parsed.data.notificationId as Id<"notifications">,
      recipientSessionToken,
    })
    if (result === "unauthorized") {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
    }

    return NextResponse.json({ success: true, message: "Notification dismissed" })
  } catch {
    return apiFailure("delete-notifications", "RECIPIENT_DISMISSAL_UNAVAILABLE", "Dismissal failed", 500)
  }
}
