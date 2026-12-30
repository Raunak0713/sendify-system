import { fetchAction } from "convex/nextjs"
import { type NextRequest, NextResponse } from "next/server"
import { api } from "../../../../convex/_generated/api"
import { rejectCrossOriginDashboardRequest } from "../../../../lib/browser-api-policy"
import { getDashboardConvexSession } from "../../../../lib/convex-auth"
import { apiFailure } from "../../../../lib/api-logger"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { readSendRequestBody } from "../../../../lib/send-request-body"
import { sendIdempotencyKeySchema, sendNotificationsApiSchema } from "../../../../lib/validations"

// Bound parser traffic independently of caller-supplied forwarding headers.
const MAX_INGRESS_REQUESTS_PER_MINUTE = 3_000

function rateLimited(retryAfterSeconds: number) {
  return NextResponse.json(
    { success: false, error: "Rate limit exceeded" },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  )
}

export async function POST(req: NextRequest) {
  const crossOrigin = rejectCrossOriginDashboardRequest(req)
  if (crossOrigin) return crossOrigin

  const ingress = checkRateLimit("send:ingress", MAX_INGRESS_REQUESTS_PER_MINUTE)
  if (!ingress.allowed) return rateLimited(ingress.resetInSeconds)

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
        ...(apiKey ? { apiKey } : {}),
        ...(idempotencyKey === null ? {} : { idempotencyKey }),
      },
      token ? { token } : {},
    )

    if ("error" in result) {
      if (result.error === "RATE_LIMIT") return rateLimited(result.retryAfterSeconds)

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

    return NextResponse.json({ success: true, ...result, data: result })
  } catch {
    return apiFailure("send-notifications", "SEND_ACCEPTANCE_UNAVAILABLE", "Failed to accept notification", 500)
  }
}
