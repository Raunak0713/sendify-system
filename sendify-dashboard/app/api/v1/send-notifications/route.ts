import { fetchAction } from "convex/nextjs"
import { type NextRequest, NextResponse } from "next/server"
import { api } from "../../../../convex/_generated/api"
import { rejectCrossOriginDashboardRequest } from "../../../../lib/browser-api-policy"
import { getDashboardConvexSession } from "../../../../lib/convex-auth"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { sendIdempotencyKeySchema, sendNotificationsApiSchema } from "../../../../lib/validations"

export async function POST(req: NextRequest) {
  const crossOrigin = rejectCrossOriginDashboardRequest(req)
  if (crossOrigin) return crossOrigin

  const body = await req.json().catch(() => null)
  const parsed = sendNotificationsApiSchema.safeParse(body)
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

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
    const { allowed, resetInSeconds } = checkRateLimit(`send:${session?.userId || `ip:${ip}`}`, 20, 60_000)
    if (!allowed) {
      return NextResponse.json(
        { success: false, error: "Rate limit exceeded" },
        { status: 429, headers: { "Retry-After": String(resetInSeconds) } },
      )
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
    return NextResponse.json({ success: false, error: "Failed to accept notification" }, { status: 500 })
  }
}
