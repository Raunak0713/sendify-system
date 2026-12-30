import { NextRequest, NextResponse } from "next/server"
import { fetchMutation } from "convex/nextjs"
import { api } from "../../../../convex/_generated/api"
import { apiFailure } from "../../../../lib/api-logger"
import { checkRouteIngress, rateLimitErrorResponse } from "../../../../lib/route-rate-limit"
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
  const ingress = checkRouteIngress("delete-notifications")
  if (ingress) return ingress

  const recipientSessionToken = getRecipientBearerToken(req)
  if (!recipientSessionToken) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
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
  } catch (error) {
    return rateLimitErrorResponse(error) ?? apiFailure("delete-notifications", "RECIPIENT_DISMISSAL_UNAVAILABLE", "Dismissal failed", 500)
  }
}
