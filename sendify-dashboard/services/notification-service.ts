class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export interface SendNotificationPayload {
  userIds: string[]
  content: string
  buttonText?: string
  buttonUrl?: string
  projectId: string
}

export const notificationApi = {
  async send(payload: SendNotificationPayload, idempotencyKey: string) {
    const unconfirmed = "Could not confirm notification acceptance. Retry the same send to check its status."
    let response: Response
    try {
      response = await fetch("/api/v1/send-notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify(payload),
      })
    } catch {
      throw new ApiError(unconfirmed, 0)
    }

    const result = await response.json().catch(() => null)
    if (!response.ok || result?.success !== true) {
      const message = result?.success === false && typeof result.error === "string" && result.error
      throw new ApiError(message || unconfirmed, response.status)
    }

    if (typeof result.notificationId !== "string" || !result.notificationId || result.delivery !== "queued") {
      throw new ApiError(unconfirmed, response.status)
    }

    return { notificationId: result.notificationId, delivery: "queued" as const }
  },
}

export { ApiError }
