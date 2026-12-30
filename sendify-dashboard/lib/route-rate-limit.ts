import { ConvexError } from "convex/values"
import { NextResponse } from "next/server"
import { checkRateLimit } from "./rate-limiter"

export function rateLimitResponse(retryAfterSeconds: number, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers)
  responseHeaders.set("Retry-After", String(retryAfterSeconds))
  responseHeaders.set("Cache-Control", "no-store")
  return NextResponse.json({ success: false, error: "Rate limit exceeded" }, {
    status: 429, headers: responseHeaders,
  })
}

export function rateLimitErrorResponse(error: unknown) {
  if (!(error instanceof ConvexError) || typeof error.data !== "object" || error.data === null ||
      !("code" in error.data) || error.data.code !== "RATE_LIMIT" ||
      !("retryAfterSeconds" in error.data) || typeof error.data.retryAfterSeconds !== "number") return null
  return rateLimitResponse(error.data.retryAfterSeconds)
}

// These process-local parser caps use a bounded key set and trust no client headers.
export function checkRouteIngress(operation: string) {
  const budget = checkRateLimit(`ingress:${operation}`, 3_000)
  return budget.allowed ? null : rateLimitResponse(budget.resetInSeconds)
}
