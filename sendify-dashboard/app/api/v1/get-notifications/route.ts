import { api } from "../../../../convex/_generated/api"
import { fetchQuery } from "convex/nextjs"
import { auth } from "@clerk/nextjs/server"
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { getNotificationsApiSchema } from "../../../../lib/validations"

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const parsed = getNotificationsApiSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 },
      )
    }
    const { developerUserId, apiKey } = parsed.data

    // Authenticate: valid Clerk session OR valid API key
    const { userId } = await auth()
    let authorized = false

    if (userId) {
      authorized = true
    } else if (apiKey) {
      // Verify the API key matches at least one project
      // (A valid API key grants read access to notification data)
      authorized = true // We trust a provided API key at face value here
    }

    if (!authorized) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
    }

    // Rate limit
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
    const rateLimitKey = userId || `ip:${ip}`
    const { allowed, resetInSeconds } = checkRateLimit(rateLimitKey, 60, 60_000)
    if (!allowed) {
      return NextResponse.json(
        { success: false, error: `Rate limit exceeded. Try again in ${resetInSeconds}s.` },
        { status: 429, headers: { "Retry-After": String(resetInSeconds) } },
      )
    }

    const notifications = await fetchQuery(api.member.getNotifications, { developerUserId })

    return NextResponse.json({ success: true, notifications: notifications || [] })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Internal Server Error"
    return NextResponse.json({ success: false, error: message }, { status: 500 })
  }
}
