import { api } from "../../../../convex/_generated/api"
import { fetchMutation, fetchQuery } from "convex/nextjs"
import { auth } from "@clerk/nextjs/server"
import { type NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "../../../../lib/rate-limiter"
import { sendNotificationsApiSchema } from "../../../../lib/validations"
import type { Id } from "../../../../convex/_generated/dataModel"
import { withRetry } from "../../../../lib/retry"
import { withLogging } from "../../../../lib/api-logger"

export async function POST(req: NextRequest) {
  try {
    return withLogging("POST /api/v1/send-notifications", async () => {
      const body = await req.json()
      const parsed = sendNotificationsApiSchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, error: parsed.error.issues[0]?.message ?? "Invalid request" },
          { status: 400 },
        )
      }
      const { userIds, content, buttonText, buttonUrl, projectId, apiKey } = parsed.data

      // Authenticate: either Clerk session OR valid API key
      const { userId } = await auth()
      let authorized = false

      if (userId) {
        const project = await fetchQuery(api.project.getProjectById, {
          projectId: projectId as Id<"projects">,
          clerkId: userId,
        })
        if (!project) {
          return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 })
        }
        const owner = await fetchQuery(api.owner.checkExisting, { clerkId: userId })
        if (owner && project.project.ownerId === owner._id) {
          authorized = true
        }
      } else if (apiKey) {
        const isValid = await fetchQuery(api.project.verifyApiKey, { projectId: projectId as Id<"projects">, apiKey })
        if (isValid) {
          authorized = true
        }
      }

      if (!authorized) {
        return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 })
      }

      // Rate limit
      const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
      const rateLimitKey = userId || `ip:${ip}`
      const { allowed, remaining, resetInSeconds } = checkRateLimit(rateLimitKey, 20, 60_000)
      if (!allowed) {
        return NextResponse.json(
          { success: false, error: `Rate limit exceeded. Try again in ${resetInSeconds}s.` },
          { status: 429, headers: { "Retry-After": String(resetInSeconds) } },
        )
      }

      // Create notifications in the database
      const notificationId = await fetchMutation(api.notification.createNotifications, {
        members: userIds,
        content,
        buttonText,
        buttonUrl,
        projectId: projectId as Id<"projects">,
        clerkId: userId || undefined,
      })

    if (!notificationId) {
      return NextResponse.json({ success: false, error: "Failed to create notification" }, { status: 500 })
    }

    // Send the notification via the socket server (with retry)
    const socketUrl = process.env.SOCKET_SERVER_URL || "https://sendify-socket.onrender.com"
    const data = await withRetry(async () => {
      const res = await fetch(`${socketUrl}/send-notification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          notificationId,
          userIds,
          content,
          buttonText,
          buttonUrl,
        }),
      })
      if (!res.ok) {
        const errorText = await res.text()
        throw new Error(`Socket server error: ${res.status} ${errorText}`)
      }
      return res.json()
    })

      return NextResponse.json({ success: true, data, notificationId })
    })
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "An unknown error occurred"
    return NextResponse.json({ success: false, error: errorMessage }, { status: 500 })
  }
}
