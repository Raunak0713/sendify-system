/**
 * Unified API service for notification operations.
 * Handles fetching, error parsing, and type-safety for all API calls.
 */

interface ApiResponse<T> {
  success: boolean
  data?: T
  error?: string
}

class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

async function request<T>(url: string, body: unknown, headers?: HeadersInit): Promise<T> {
  const requestHeaders = new Headers(headers)
  requestHeaders.set("Content-Type", "application/json")
  const res = await fetch(url, {
    method: "POST",
    headers: requestHeaders,
    body: JSON.stringify(body),
  })

  const json: ApiResponse<T> = await res.json()

  if (!res.ok || !json.success) {
    throw new ApiError(json.error || `Request failed (${res.status})`, res.status)
  }

  return json.data as T
}

// ─── Public API ──────────────────────────────────────

export interface SendNotificationPayload {
  userIds: string[]
  content: string
  buttonText?: string
  buttonUrl?: string
  projectId: string
}

export interface GetNotificationsPayload {
  developerUserId: string
  apiKey?: string
}

export interface DeleteNotificationPayload {
  notificationId: string
  developerUserId: string
}

export const notificationApi = {
  send(payload: SendNotificationPayload, idempotencyKey: string) {
    return request<{ notificationId: string; delivery: "queued" }>("/api/v1/send-notifications", payload, {
      "Idempotency-Key": idempotencyKey,
    })
  },

  get(payload: GetNotificationsPayload) {
    return request<{ notifications: unknown[] }>("/api/v1/get-notifications", payload)
  },

  delete(payload: DeleteNotificationPayload) {
    return request<{ message: string }>("/api/v1/delete-notifications", payload)
  },
}

export { ApiError }
