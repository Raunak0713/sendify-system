import dotenv from "dotenv"
import { createRelay, type RecipientScope } from "./relay"

dotenv.config()

const convexUrl = process.env.CONVEX_URL?.replace(/\/+$/, "")
if (!convexUrl) throw new Error("CONVEX_URL is required")

const { server } = createRelay({
  publisherToken: process.env.SOCKET_PUBLISHER_TOKEN ?? "",
  frontendOrigin: process.env.FRONTEND_URL || "*",
  resolveRecipient: async (recipientSessionToken) => {
    const response = await fetch(`${convexUrl}/api/action`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "notification:resolveRelayRecipientSession",
        args: { recipientSessionToken },
        format: "json",
      }),
    })

    if (!response.ok) return null
    const result = await response.json() as { status?: string; value?: RecipientScope | null }
    return result.status === "success" ? result.value ?? null : null
  },
})

const port = process.env.PORT || 5000
server.listen(port, () => console.info(`Socket relay listening on port ${port}`))
