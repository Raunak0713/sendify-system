import { readServiceOrigin } from "./service-origin"

const requiredKeys = [
  "CLERK_SECRET_KEY",
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_CLERK_SIGN_IN_URL",
  "NEXT_PUBLIC_CLERK_SIGN_UP_URL",
  "CLERK_JWT_ISSUER_DOMAIN",
  "NEXT_PUBLIC_CONVEX_URL",
] as const

const billingKeys = [
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "BILLING_FULFILLMENT_TOKEN",
] as const

function validateClerkPair(issuer: string, environment: NodeJS.ProcessEnv) {
  const publishable = /^pk_(test|live)_([A-Za-z0-9+/=_-]+)$/.exec(environment.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY!)
  const secretMode = /^sk_(test|live)_/.exec(environment.CLERK_SECRET_KEY!)?.[1]
  if (!publishable?.[2] || publishable[1] !== secretMode) {
    throw new Error("Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY for the same Clerk environment.")
  }
  const frontend = Buffer.from(publishable[2], "base64").toString("utf8")
  if (frontend !== new URL(issuer).host + "$") {
    throw new Error("CLERK_JWT_ISSUER_DOMAIN must match the Clerk frontend host in NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY.")
  }
}

export function validateEnv() {
  const environment = process.env
  const billingSetting = environment.NEXT_PUBLIC_SENDIFY_BILLING_ENABLED
  if (billingSetting !== undefined && billingSetting !== "true" && billingSetting !== "false") {
    throw new Error("Set NEXT_PUBLIC_SENDIFY_BILLING_ENABLED to true or false.")
  }
  const required = billingSetting !== "false" ? [...requiredKeys, ...billingKeys] : requiredKeys
  const missing = required.filter((key) => !environment[key]?.trim())
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}. See sendify-dashboard/.env.example.`)
  }

  const issuer = readServiceOrigin(environment.CLERK_JWT_ISSUER_DOMAIN, false)
  if (!issuer) throw new Error("Set CLERK_JWT_ISSUER_DOMAIN to an HTTPS origin.")
  validateClerkPair(issuer, environment)

  const convexOrigin = readServiceOrigin(environment.NEXT_PUBLIC_CONVEX_URL)
  if (!convexOrigin) throw new Error("Set NEXT_PUBLIC_CONVEX_URL to an HTTPS origin or a local HTTP loopback origin.")
  const convexHost = new URL(convexOrigin).hostname
  if (convexHost.endsWith(".convex.site")) {
    throw new Error("Set NEXT_PUBLIC_CONVEX_URL to the Convex deployment origin, not the HTTP Actions origin.")
  }
  const deployment = environment.CONVEX_DEPLOYMENT?.trim().replace(/^(dev|prod|preview):/, "")
  if (deployment && convexHost.endsWith(".convex.cloud") && convexHost !== `${deployment}.convex.cloud`) {
    throw new Error("NEXT_PUBLIC_CONVEX_URL must match CONVEX_DEPLOYMENT.")
  }

  const socketUrl = environment.NEXT_PUBLIC_SOCKET_SERVER_URL?.trim()
  if (socketUrl && !readServiceOrigin(socketUrl)) {
    throw new Error("Set NEXT_PUBLIC_SOCKET_SERVER_URL to an HTTPS origin or a local HTTP loopback origin.")
  }
}
