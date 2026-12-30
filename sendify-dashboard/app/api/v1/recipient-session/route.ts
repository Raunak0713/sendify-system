import { createHash, randomBytes } from "node:crypto"
import { fetchMutation } from "convex/nextjs"
import { NextResponse } from "next/server"
import { z } from "zod"
import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
import { rejectCrossOriginDashboardRequest } from "../../../../lib/browser-api-policy"
import { getDashboardConvexSession } from "../../../../lib/convex-auth"
import { apiFailure } from "../../../../lib/api-logger"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { MAX_RECIPIENT_ID_LENGTH } from "../../../../lib/constants"

const requestSchema = z.object({
  projectId: z.string().min(1).max(128),
  developerUserId: z.string().min(1).max(MAX_RECIPIENT_ID_LENGTH).refine((value) => value.trim().length > 0),
})

const responseHeaders = { "Cache-Control": "no-store" }

export async function POST(request: Request) {
  const crossOrigin = rejectCrossOriginDashboardRequest(request)
  if (crossOrigin) return crossOrigin

  try {
    const session = await getDashboardConvexSession()
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers: responseHeaders })
    }

    if (!request.headers.get("content-type")?.includes("application/json")) {
      return NextResponse.json({ success: false, error: "Expected JSON" }, { status: 415, headers: responseHeaders })
    }

    const allowed = checkRateLimit(`recipient-session:${session.userId}`, 60, 60_000)
    if (!allowed.allowed) {
      return NextResponse.json({
        success: false, error: "Too many requests",
      }, {
        status: 429,
        headers: { ...responseHeaders, "Retry-After": String(allowed.resetInSeconds) },
      })
    }

    const body = requestSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) {
      return NextResponse.json({ success: false, error: "Invalid recipient" }, { status: 400, headers: responseHeaders })
    }

    const recipientSession = randomBytes(32).toString("base64url")
    const tokenDigest = createHash("sha256").update(recipientSession).digest("hex")
    const expiresAt = await fetchMutation(api.recipientSession.createRecipientSession, {
      projectId: body.data.projectId as Id<"projects">,
      developerUserId: body.data.developerUserId,
      tokenDigest,
    }, { token: session.token })

    if (expiresAt === null) {
      return NextResponse.json({ success: false, error: "Project not found" }, { status: 404, headers: responseHeaders })
    }
    return NextResponse.json({ success: true, recipientSession, expiresAt }, { headers: responseHeaders })
  } catch {
    return apiFailure("recipient-session", "RECIPIENT_SESSION_UNAVAILABLE", "Unable to create a recipient session", 500, responseHeaders)
  }
}
