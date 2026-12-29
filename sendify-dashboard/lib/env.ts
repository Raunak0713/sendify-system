/**
 * Validates that required environment variables are present at startup.
 * Throws with a clear message if any are missing, preventing silent failures.
 */

const REQUIRED_SERVER_VARS = [
  "CLERK_SECRET_KEY",
  "SOCKET_SERVER_URL",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
] as const

const REQUIRED_PUBLIC_VARS = [
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_CLERK_SIGN_IN_URL",
  "NEXT_PUBLIC_CLERK_SIGN_UP_URL",
] as const

/** Call once at app startup (e.g., in root layout or middleware). */
export function validateEnv() {
  if (typeof window !== "undefined") return // server-side only

  const missing: string[] = []

  for (const key of REQUIRED_SERVER_VARS) {
    if (!process.env[key]) missing.push(key)
  }
  for (const key of REQUIRED_PUBLIC_VARS) {
    if (!process.env[key]) missing.push(key)
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables:\n  ${missing.join("\n  ")}\n\n` +
        "Copy .env.example to .env.local and fill in the values.",
    )
  }
}

/** Call at startup to validate — only runs once on the server. */
export function ensureEnv() {
  if (typeof window === "undefined") {
    validateEnv()
  }
}
