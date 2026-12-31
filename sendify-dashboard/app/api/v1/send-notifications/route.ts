import { fetchAction } from "convex/nextjs"
import { type NextRequest, NextResponse } from "next/server"
import { api } from "../../../../convex/_generated/api"
import { rejectCrossOriginDashboardRequest } from "../../../../lib/browser-api-policy"
import { getDashboardConvexSession } from "../../../../lib/convex-auth"
import { apiFailure, withLogging } from "../../../../lib/api-logger"
import { isNotificationRequestId } from "../../../../lib/notification-telemetry"
import { checkRouteIngress, rateLimitResponse } from "../../../../lib/route-rate-limit"
import { readSendRequestBody } from "../../../../lib/send-request-body"
import { sendIdempotencyKeySchema, sendNotificationsApiSchema } from "../../../../lib/validations"

export function POST(req: NextRequest) {
  return withLogging("send-notifications", (requestId) => handlePost(req, requestId), "notification_accept_latency")
}

async function handlePost(req: NextRequest, requestId: string) {
  const crossOrigin = rejectCrossOriginDashboardRequest(req)
  if (crossOrigin) return crossOrigin

  const ingress = checkRouteIngress("send-notifications")
  if (ingress) return ingress

  const requestBody = await readSendRequestBody(req)
  if (requestBody.tooLarge) {
    return NextResponse.json({ success: false, error: "Send request body is too large" }, { status: 413 })
  }

  const parsed = sendNotificationsApiSchema.safeParse(requestBody.body)
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid send request" }, { status: 400 })
  }

  const idempotencyKey = req.headers.get("idempotency-key")
  if (idempotencyKey !== null && !sendIdempotencyKeySchema.safeParse(idempotencyKey).success) {
    return NextResponse.json({ success: false, error: "Invalid idempotency key" }, { status: 400 })
  }

  const projectHeader = req.headers.get("x-project-id")
  const apiKey = req.headers.get("x-api-key")
  if ((projectHeader !== null && projectHeader !== parsed.data.projectId) ||
      (apiKey !== null && (!apiKey || apiKey.length > 256 || !projectHeader))) {
    return NextResponse.json({ success: false, error: "Invalid send credentials" }, { status: 400 })
  }

  try {
    const session = apiKey === null ? await getDashboardConvexSession() : null
    const token = session?.token
    if (!apiKey && !token) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
    }

    const result = await fetchAction(api.notification.sendNotifications,
      {
        ...parsed.data,
        requestId,
        ...(apiKey ? { apiKey } : {}),
        ...(idempotencyKey === null ? {} : { idempotencyKey }),
      },
      token ? { token } : {},
    )

    if ("error" in result) {
      if (result.error === "RATE_LIMIT") return rateLimitResponse(result.retryAfterSeconds)

      switch (result.error) {
        case "UNAUTHORIZED":
          return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
        case "INVALID_SEND":
          return NextResponse.json({ success: false, error: "Invalid send request" }, { status: 400 })
        case "SEND_LIMIT":
          return NextResponse.json({ success: false, error: "Insufficient notification quota" }, { status: 409 })
        case "IDEMPOTENCY_CONFLICT":
          return NextResponse.json({ success: false, error: "Idempotency key already used for a different send" }, { status: 409 })
      }
    }

    const { acceptanceRequestId, ...data } = result
    const headers = isNotificationRequestId(acceptanceRequestId)
      ? { "X-Acceptance-Request-Id": acceptanceRequestId }
      : undefined
    return NextResponse.json({ success: true, ...data, data }, { headers })
  } catch {
    return apiFailure("send-notifications", "SEND_ACCEPTANCE_UNAVAILABLE", "Failed to accept notification", 500, undefined, requestId)
  }
}
