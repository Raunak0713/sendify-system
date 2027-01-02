import { readBrowserOrigins } from "./browser-origins"

export function readRelayConfig(env: NodeJS.ProcessEnv) {
  const runtime = env.NODE_ENV
  if (runtime !== "development" && runtime !== "test" && runtime !== "production") {
    throw new Error("NODE_ENV must be development, test, or production")
  }
  const production = runtime === "production"

  const convexUrl = readConvexOrigin(env.CONVEX_URL ?? (production ? undefined : "http://127.0.0.1:3210"), production)
  const publisherToken = env.SOCKET_PUBLISHER_TOKEN
  if (!publisherToken || !/^[!-~]+$/.test(publisherToken)) {
    throw new Error("SOCKET_PUBLISHER_TOKEN must be a nonempty bearer token without whitespace")
  }

  const frontendOrigin = env.FRONTEND_URL ?? (production ? undefined : "http://localhost:3000")
  readBrowserOrigins(frontendOrigin, production)

  const portValue = env.PORT ?? (production ? undefined : "5000")
  const port = Number(portValue)
  if (!portValue || !/^\d{1,5}$/.test(portValue) || port > 65535 || (production && port === 0)) {
    throw new Error("PORT must be an integer from 1 to 65535 (0 is allowed locally)")
  }

  return {
    convexUrl,
    redisUrl: readRedisUrl(env.REDIS_URL),
    publisherToken,
    frontendOrigin,
    requireBrowserOrigin: production,
    port,
    host: production ? undefined : "127.0.0.1",
  }
}

// Only needed to run more than one relay process.
function readRedisUrl(value: string | undefined) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if ((url.protocol === "redis:" || url.protocol === "rediss:") && url.hostname) return value
  } catch {
    // The address can contain a password, so keep it out of the startup error.
  }
  throw new Error("REDIS_URL must be a redis:// or rediss:// address")
}

function readConvexOrigin(value: string | undefined, production: boolean) {
  try {
    if (value) {
      const url = new URL(value)
      const https = url.protocol === "https:"
      const localHttp = !production && url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
      if ((https || localHttp) && !url.hostname.includes("*") &&
          (value === url.origin || value === url.origin + "/")) return url.origin
    }
  } catch {
    // Keep potentially sensitive configuration values out of the startup error.
  }
  throw new Error("CONVEX_URL must be an HTTPS deployment origin (HTTP loopback is allowed locally)")
}
