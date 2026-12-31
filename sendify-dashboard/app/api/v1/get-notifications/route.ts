import { fetchAction } from "convex/nextjs"
import { NextResponse } from "next/server"
import { api } from "../../../../convex/_generated/api"
import { apiFailure, withLogging } from "../../../../lib/api-logger"
import { checkRouteIngress, rateLimitErrorResponse } from "../../../../lib/route-rate-limit"
import { recipientPreflight, recipientResponse } from "../../../../lib/browser-api-policy"
import { isHistoryCursor } from "../../../../lib/history-pagination"
import { getRecipientBearerToken } from "../../../../lib/recipient-session"

const responseHeaders = { "Cache-Control": "no-store" }

export function OPTIONS(request: Request) {
  return recipientPreflight(request, ["Authorization"])
}

export function POST(request: Request) {
  return withLogging("get-notifications", (requestId) =>
    recipientResponse(request, () => handlePost(request, requestId)), "notification_history_recovery")
}

async function handlePost(request: Request, requestId: string) {
  const ingress = checkRouteIngress("get-notifications")
  if (ingress) return ingress

  const recipientSessionToken = getRecipientBearerToken(request)
  if (!recipientSessionToken) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers: responseHeaders })
  }

  const cursor = new URL(request.url).searchParams.get("cursor") ?? undefined
  if (cursor !== undefined && !isHistoryCursor(cursor)) {
    return NextResponse.json({ success: false, error: "Invalid history cursor" }, { status: 400, headers: responseHeaders })
  }

  try {
    const history = await fetchAction(api.member.getNotificationPage, { recipientSessionToken, cursor })
    if (!history) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers: responseHeaders })
    }
    return NextResponse.json({
      success: true,
      notifications: history.page,
      ...(history.isDone ? {} : { nextCursor: history.continueCursor }),
    }, { headers: responseHeaders })
  } catch (error) {
    return rateLimitErrorResponse(error) ?? apiFailure("get-notifications", "RECIPIENT_HISTORY_UNAVAILABLE", "Unable to load notifications", 500, responseHeaders, requestId)
  }
}
