import dotenv from "dotenv"
import { createRelay, type RecipientScope } from "./relay"

dotenv.config()

const convexUrl = process.env.CONVEX_URL?.replace(/\/+$/, "")
if (!convexUrl) throw new Error("CONVEX_URL is required")

async function convexAction<T>(path: string, args: object, deadline: number): Promise<T | null> {
  const response = await fetch(`${convexUrl}/api/action`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(deadline),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, args, format: "json" }),
  })

  if (!response.ok) throw new Error("Convex authorization unavailable")
  const result = await response.json() as { status?: string; value?: T | null }
  if (result.status !== "success") throw new Error("Convex authorization unavailable")
  return result.value ?? null
}

const publisherToken = process.env.SOCKET_PUBLISHER_TOKEN ?? ""
const { server } = createRelay({
  publisherToken,
  frontendOrigin: process.env.FRONTEND_URL,
  requireBrowserOrigin: process.env.NODE_ENV === "production",
  resolveRecipient: (recipientSessionToken) => convexAction<RecipientScope>(
    "notification:resolveRelayRecipientSession", { recipientSessionToken }, 5_000,
  ),
  authorizePublication: async (publication) => (await convexAction<boolean>(
    "outbox:authorizePublication", { publication, publisherToken }, 4_000,
  )) === true,
})

const port = process.env.PORT || 5000
server.listen(port, () => console.info(`Socket relay listening on port ${port}`))
