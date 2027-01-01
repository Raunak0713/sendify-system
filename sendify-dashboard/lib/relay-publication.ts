import { v } from "convex/values"
import { isNotificationRequestId } from "./notification-telemetry"

export const relayErrorCode = v.union(
  v.literal("INVALID_PUBLICATION"),
  v.literal("PUBLISHER_UNAUTHORIZED"),
  v.literal("PUBLICATION_FORBIDDEN"),
  v.literal("RELAY_UNAVAILABLE"),
  v.literal("RELAY_OVERLOADED"),
)

const recovery = {
  INVALID_PUBLICATION: {
    statuses: [400, 413], retryable: false, message: "Ask your integration administrator to correct the relay request.",
  },
  PUBLISHER_UNAUTHORIZED: {
    statuses: [401], retryable: false, message: "Ask your integration administrator to check the relay credentials.",
  },
  PUBLICATION_FORBIDDEN: {
    statuses: [403], retryable: false, message: "Contact support to review the relay authorization.",
  },
  RELAY_OVERLOADED: {
    statuses: [429, 503], retryable: true, message: "Check notification history while live routing retries.",
  },
  RELAY_UNAVAILABLE: {
    statuses: [503], retryable: true, message: "Check the recipient's notification history. Contact support if live updates remain unavailable.",
  },
} satisfies Record<typeof relayErrorCode.type, { statuses: number[]; retryable: boolean; message: string }>

export function readRelayError(value: unknown, status: number) {
  if (typeof value !== "object" || value === null || !("code" in value) ||
      typeof value.code !== "string" || !Object.prototype.hasOwnProperty.call(recovery, value.code) ||
      !("requestId" in value) || typeof value.requestId !== "string" ||
      !isNotificationRequestId(value.requestId) || !("retryable" in value)) return
  const code = value.code as typeof relayErrorCode.type
  if (recovery[code].statuses.includes(status) && recovery[code].retryable === value.retryable) return code
}

export function relayRecoveryMessage(code: typeof relayErrorCode.type) {
  return recovery[code].message
}

export function readRelayRetryAfter(value: string | null) {
  if (!value || !/^\d{1,2}$/.test(value)) return
  const seconds = Number(value)
  if (seconds > 0 && seconds <= 60) return seconds * 1_000
}
