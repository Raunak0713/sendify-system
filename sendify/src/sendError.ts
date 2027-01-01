export type SendifySendErrorCode =
  | "INVALID_SEND"
  | "UNAUTHORIZED"
  | "SEND_LIMIT"
  | "IDEMPOTENCY_CONFLICT"
  | "RATE_LIMIT"
  | "SEND_REJECTED"
  | "SEND_ACCEPTANCE_UNAVAILABLE"
  | "SEND_NETWORK_ERROR"
  | "INVALID_SEND_RESPONSE"
  | "SEND_TIMEOUT"
  | "SEND_ABORTED"

export class SendifySendError extends Error {
  constructor(
    message: string,
    public readonly code: SendifySendErrorCode,
    public readonly outcome: "not_sent" | "unknown",
    public readonly retry: "never" | "after_cooldown" | "same_idempotency_key" | "allowed",
    public readonly requestId?: string,
    public readonly status?: number,
    public readonly retryAfterSeconds?: number,
  ) {
    super(`Sendify: ${message}`)
    this.name = "SendifySendError"
  }
}

export function readRequestId(header: string | null | undefined) {
  return header && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(header)
    ? header : undefined
}

export function responseError(response: Response, body: unknown, requestId?: string) {
  const status = response.status
  switch (status) {
    case 400:
    case 413:
    case 422:
      return new SendifySendError(`Invalid send request (${status})`, "INVALID_SEND", "not_sent", "never", requestId, status)
    case 401:
    case 403:
      return new SendifySendError(`Send unauthorized (${status})`, "UNAUTHORIZED", "not_sent", "never", requestId, status)
    case 409: {
      const code = typeof body === "object" && body !== null && "code" in body ? body.code : undefined
      if (code === "IDEMPOTENCY_CONFLICT") {
        return new SendifySendError("Key already used for a different send", code, "not_sent", "never", requestId, status)
      }
      if (code === "SEND_LIMIT") {
        return new SendifySendError("Insufficient notification quota", code, "not_sent", "never", requestId, status)
      }
      break
    }
    case 429: {
      const value = response.headers?.get("Retry-After")
      const seconds = value && /^[0-9]+$/.test(value) ? Number(value) : NaN
      return new SendifySendError("Send rate limit exceeded", "RATE_LIMIT", "not_sent", "after_cooldown", requestId, status,
        Number.isSafeInteger(seconds) ? seconds : undefined)
    }
  }
  if (status >= 400 && status < 500 && status !== 408) {
    return new SendifySendError(`Notification was rejected (${status})`, "SEND_REJECTED", "not_sent", "never", requestId, status)
  }
  return new SendifySendError(`Could not confirm notification acceptance (${status})`,
    "SEND_ACCEPTANCE_UNAVAILABLE", "unknown", "same_idempotency_key", requestId, status)
}
