/**
 * Application-wide constants.
 * Keep magic numbers and configuration values here to avoid duplication.
 */

// ─── Owner defaults ──────────────────────────────────
export const OWNER_DEFAULTS = {
  MAX_PROJECTS: 3,
  TOTAL_CREDITS: 5,
  TOTAL_NOTIFICATIONS: 500, // totalCredits * 100
} as const

// ─── Credits ─────────────────────────────────────────
export const NOTIFICATIONS_PER_CREDIT = 100

// ─── Cron ────────────────────────────────────────────
export const INACTIVE_USER_CLEANUP_HOURS = 720 // 30 days

// ─── Notification packs (Razorpay amounts in paise) ───
export const NOTIFICATION_PACKS = [
  { id: "pack-1000", notifications: 1_000, amountPaise: 99_00, label: "₹99", popular: false },
  { id: "pack-3000", notifications: 3_000, amountPaise: 249_00, label: "₹249", popular: true },
  { id: "pack-7000", notifications: 7_000, amountPaise: 499_00, label: "₹499", popular: false },
  { id: "pack-16000", notifications: 16_000, amountPaise: 999_00, label: "₹999", popular: false },
] as const

export type NotificationPack = (typeof NOTIFICATION_PACKS)[number]

/**
 * Calculate notifications for a custom amount (in rupees).
 * Uses piecewise interpolation between pack price points
 * so custom amounts stay consistent with the fixed packs.
 */
export function calculateNotifications(amountInr: number): number {
  // Clamp to valid range
  const amount = Math.max(10, Math.min(100_000, amountInr))

  if (amount >= 999) {
    return Math.floor(amount * 16_000 / 999)
  }
  if (amount >= 499) {
    const t = (amount - 499) / (999 - 499)
    return Math.floor(7_000 + t * (16_000 - 7_000))
  }
  if (amount >= 249) {
    const t = (amount - 249) / (499 - 249)
    return Math.floor(3_000 + t * (7_000 - 3_000))
  }
  if (amount >= 99) {
    const t = (amount - 99) / (249 - 99)
    return Math.floor(1_000 + t * (3_000 - 1_000))
  }
  // For amounts below the smallest pack, use the same per-unit rate
  return Math.floor(amount * 1_000 / 99)
}

/** Inverse: approximate the price (in ₹) for a desired notification count */
export function calculatePrice(notifications: number): number {
  // Binary search to find the right amount
  let lo = 10, hi = 100_000
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (calculateNotifications(mid) < notifications) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  return lo
}

export const MAX_RECIPIENT_ID_LENGTH = 256

// ─── Rate limiting ───────────────────────────────────
export const RATE_LIMITS = {
  SEND_NOTIFICATIONS: { max: 20, windowMs: 60_000 },
  GET_NOTIFICATIONS: { max: 60, windowMs: 60_000 },
  DELETE_NOTIFICATIONS: { max: 30, windowMs: 60_000 },
  CREATE_RECIPIENT_SESSION: { max: 60, windowMs: 60_000 },
  CREATE_ORDER: { max: 10, windowMs: 60_000 },
  VERIFY_PAYMENT: { max: 10, windowMs: 60_000 },
} as const

// ─── UI breakpoints ──────────────────────────────────
export const MOBILE_BREAKPOINT = 768
