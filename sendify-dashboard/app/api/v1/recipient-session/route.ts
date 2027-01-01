import { createHash, randomBytes } from "node:crypto"
import { fetchMutation } from "convex/nextjs"
import { NextResponse } from "next/server"
import { z } from "zod"
import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
import { rejectCrossOriginDashboardRequest } from "../../../../lib/browser-api-policy"
import { getDashboardConvexSession } from "../../../../lib/convex-auth"
import { apiFailure } from "../../../../lib/api-logger"
import { checkRouteIngress, rateLimitErrorResponse } from "../../../../lib/route-rate-limit"
import { MAX_RECIPIENT_ID_LENGTH } from "../../../../lib/constants"

const projectIdSchema = z.string().min(1).max(128)
const requestSchema = z.object({
  projectId: projectIdSchema,
  developerUserId: z.string().min(1).max(MAX_RECIPIENT_ID_LENGTH).refine((value) => value.trim().length > 0),
})

const responseHeaders = { "Cache-Control": "no-store" }

export async function POST(request: Request) {
  const crossOrigin = rejectCrossOriginDashboardRequest(request)
  if (crossOrigin) return crossOrigin

  const ingress = checkRouteIngress("recipient-session")
  if (ingress) return ingress

  try {
    const session = await getDashboardConvexSession()
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers: responseHeaders })
    }

    if (!request.headers.get("content-type")?.includes("application/json")) {
      return NextResponse.json({ success: false, error: "Expected JSON" }, { status: 415, headers: responseHeaders })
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
  } catch (error) {
    return rateLimitErrorResponse(error) ?? apiFailure("recipient-session", "RECIPIENT_SESSION_UNAVAILABLE", "Unable to create a recipient session", 500, responseHeaders)
  }
}

export async function DELETE(request: Request) {
  const crossOrigin = rejectCrossOriginDashboardRequest(request)
  if (crossOrigin) return crossOrigin

  const ingress = checkRouteIngress("recipient-session-revocation")
  if (ingress) return ingress

  try {
    const session = await getDashboardConvexSession()
    if (!session) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers: responseHeaders })
    }

    const projectId = projectIdSchema.safeParse(request.headers.get("X-Project-Id"))
    const recipientSession = request.headers.get("X-Recipient-Session")
    if (!projectId.success || !recipientSession || !/^[A-Za-z0-9_-]{43}$/.test(recipientSession)) {
      return NextResponse.json({ success: false, error: "Invalid recipient session" }, { status: 400, headers: responseHeaders })
    }

    const tokenDigest = createHash("sha256").update(recipientSession).digest("hex")
    const revoked = await fetchMutation(api.recipientSession.revokeRecipientSession, {
      projectId: projectId.data as Id<"projects">,
      tokenDigest,
    }, { token: session.token })
    if (!revoked) {
      return NextResponse.json({ success: false, error: "Project not found" }, { status: 404, headers: responseHeaders })
    }
    return new NextResponse(null, { status: 204, headers: responseHeaders })
  } catch (error) {
    return rateLimitErrorResponse(error) ?? apiFailure("recipient-session-revocation", "RECIPIENT_SESSION_UNAVAILABLE", "Unable to revoke the recipient session", 500, responseHeaders)
  }
}
