/**
 * Simple in-memory rate limiter.
 * Tracks requests by a key (IP, userId, etc.) and enforces a max number
 * of requests per rolling window. State lives only as long as the Node
 * process — it does not persist across cold starts.
 */

import { RATE_LIMITS } from "./constants"

interface Entry {
  count: number
  resetAt: number
}

const store = new Map<string, Entry>()

// Sweep expired entries every 60s so the map doesn't grow unboundedly.
const SWEEP_INTERVAL_MS = 60_000
let lastSweep = Date.now()

function sweep() {
  const now = Date.now()
  if (now - lastSweep < SWEEP_INTERVAL_MS) return
  lastSweep = now
  for (const [key, entry] of store) {
    if (now >= entry.resetAt) store.delete(key)
  }
}

interface RateLimitResult {
  allowed: boolean
  remaining: number
  resetInSeconds: number
}

/**
 * Check whether `key` is allowed to proceed.
 *
 * @param key     Unique identifier for the client (IP, userId, etc.)
 * @param maxAttempts  Max requests allowed in the window (default 30)
 * @param windowMs     Rolling window duration in ms (default 60 000 = 1 minute)
 */
export function checkRateLimit(key: string, maxAttempts = 30, windowMs = 60_000): RateLimitResult {
  sweep()

  const now = Date.now()
  const entry = store.get(key)

  if (!entry || now >= entry.resetAt) {
    store.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: maxAttempts - 1, resetInSeconds: Math.ceil(windowMs / 1000) }
  }

  entry.count += 1

  if (entry.count > maxAttempts) {
    const resetInSeconds = Math.ceil((entry.resetAt - now) / 1000)
    return { allowed: false, remaining: 0, resetInSeconds }
  }

  return {
    allowed: true,
    remaining: maxAttempts - entry.count,
    resetInSeconds: Math.ceil((entry.resetAt - now) / 1000),
  }
}
