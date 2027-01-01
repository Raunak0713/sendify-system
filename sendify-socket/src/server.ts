import { readFileSync } from "node:fs"
import { join } from "node:path"
import dotenv from "dotenv"
import { readRelayConfig } from "./config"
import { createRelay, type RecipientScope } from "./relay"

dotenv.config()

const config = readRelayConfig(process.env)
const { convexUrl, publisherToken } = config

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

const { version: serviceVersion } = JSON.parse(readFileSync(join(__dirname, "../package.json"), "utf8")) as { version: string }

const { server, drain } = createRelay({
  serviceVersion,
  publisherToken,
  frontendOrigin: config.frontendOrigin,
  requireBrowserOrigin: config.requireBrowserOrigin,
  resolveRecipient: (recipientSessionToken) => convexAction<RecipientScope>(
    "notification:resolveRelayRecipientSession", { recipientSessionToken }, 5_000,
  ),
  authorizePublication: async (publication) => (await convexAction<boolean>(
    "outbox:authorizePublication", { publication, publisherToken }, 4_000,
  )) === true,
})

server.listen(config.port, config.host, () => {
  const address = server.address()
  if (address && typeof address === "object") {
    console.info(`Socket relay ${serviceVersion} starting in ${process.env.NODE_ENV}`)
    console.info(`Socket relay listening on port ${address.port}`)
  }
})

const exitDeadlineMs = 10_000
function shutDown() {
  console.info("Socket relay draining")
  setTimeout(() => process.exit(1), exitDeadlineMs).unref()
  drain().then(() => {
    console.info("Socket relay stopped")
    process.exit(0)
  }, () => process.exit(1))
}
process.once("SIGTERM", shutDown)
process.once("SIGINT", shutDown)
