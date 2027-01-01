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

function sendRejection(code: string, error: string, status: number) {
  return NextResponse.json({ success: false, error, code }, { status })
}

async function handlePost(req: NextRequest, requestId: string) {
  const crossOrigin = rejectCrossOriginDashboardRequest(req)
  if (crossOrigin) return crossOrigin

  const ingress = checkRouteIngress("send-notifications")
  if (ingress) return ingress

  const requestBody = await readSendRequestBody(req)
  if (requestBody.tooLarge) {
    return sendRejection("INVALID_SEND", "Send request body is too large", 413)
  }

  const parsed = sendNotificationsApiSchema.safeParse(requestBody.body)
  if (!parsed.success) {
    return sendRejection("INVALID_SEND", "Invalid send request", 400)
  }

  const idempotencyKey = req.headers.get("idempotency-key")
  if (idempotencyKey !== null && !sendIdempotencyKeySchema.safeParse(idempotencyKey).success) {
    return sendRejection("INVALID_SEND", "Invalid idempotency key", 400)
  }

  const projectHeader = req.headers.get("x-project-id")
  const apiKey = req.headers.get("x-api-key")
  if ((projectHeader !== null && projectHeader !== parsed.data.projectId) ||
      (apiKey !== null && (!apiKey || apiKey.length > 256 || !projectHeader))) {
    return sendRejection("INVALID_SEND", "Invalid send credentials", 400)
  }

  try {
    const session = apiKey === null ? await getDashboardConvexSession() : null
    const token = session?.token
    if (!apiKey && !token) {
      return sendRejection("UNAUTHORIZED", "Unauthorized", 401)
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
          return sendRejection("UNAUTHORIZED", "Unauthorized", 401)
        case "INVALID_SEND":
          return sendRejection("INVALID_SEND", "Invalid send request", 400)
        case "SEND_LIMIT":
          return sendRejection("SEND_LIMIT", "Insufficient notification quota", 409)
        case "IDEMPOTENCY_CONFLICT":
          return sendRejection("IDEMPOTENCY_CONFLICT", "Idempotency key already used for a different send", 409)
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
