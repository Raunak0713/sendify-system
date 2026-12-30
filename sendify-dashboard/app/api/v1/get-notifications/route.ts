import { fetchAction } from "convex/nextjs"
import { NextResponse } from "next/server"
import { api } from "../../../../convex/_generated/api"
import { apiFailure } from "../../../../lib/api-logger"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { recipientPreflight, recipientResponse } from "../../../../lib/browser-api-policy"
import { getRecipientBearerToken } from "../../../../lib/recipient-session"

const responseHeaders = { "Cache-Control": "no-store" }

export function OPTIONS(request: Request) {
  return recipientPreflight(request, ["Authorization"])
}

export function POST(request: Request) {
  return recipientResponse(request, () => handlePost(request))
}

async function handlePost(request: Request) {
  const recipientSessionToken = getRecipientBearerToken(request)
  if (!recipientSessionToken) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers: responseHeaders })
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
  const budget = checkRateLimit(`recipient-history:${ip}`, 60, 60_000)
  if (!budget.allowed) {
    return NextResponse.json({
      success: false, error: "Too many requests",
    }, {
      status: 429,
      headers: { ...responseHeaders, "Retry-After": String(budget.resetInSeconds) },
    })
  }

  try {
    const notifications = await fetchAction(api.member.getNotifications, { recipientSessionToken })
    if (!notifications) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers: responseHeaders })
    }
    return NextResponse.json({ success: true, notifications }, { headers: responseHeaders })
  } catch {
    return apiFailure("get-notifications", "RECIPIENT_HISTORY_UNAVAILABLE", "Unable to load notifications", 500, responseHeaders)
  }
}
