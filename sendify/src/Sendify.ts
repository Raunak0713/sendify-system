export type SendifyConfig = {
  /** Base URL for the REST API. Defaults to https://sendify.100xbuild.com */
  baseUrl?: string
}

export type SendNotificationOptions = {
  /** Reuse this project-scoped key when retrying the same send after an uncertain outcome. */
  idempotencyKey?: string
}

class Sendify {
  private apiKey: string;
  private projectId: string;
  private baseUrl: string;

  constructor(apiKey: string, projectId: string, config?: SendifyConfig) {
    if (typeof window !== "undefined" && typeof document !== "undefined") {
      throw new Error("Sendify: the sender must run on the server. Use NotificationFeed from sendify/client in browser code");
    }
    if (!apiKey) throw new Error("Sendify: apiKey is required");
    if (!projectId) throw new Error("Sendify: projectId is required");
    this.apiKey = apiKey;
    this.projectId = projectId;
    this.baseUrl = (config?.baseUrl ?? "https://sendify.100xbuild.com").replace(/\/+$/, "");
  }

  async sendNotifications(
    userIds: string[],
    content: string,
    buttonText?: string,
    buttonUrl?: string,
    options?: SendNotificationOptions,
  ) {
    if (!userIds.length) throw new Error("Sendify: userIds must be a non-empty array");
    if (!content) throw new Error("Sendify: content is required");

    const response = await fetch(`${this.baseUrl}/api/v1/send-notifications`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "x-project-id": this.projectId,
        ...(options?.idempotencyKey === undefined ? {} : { "Idempotency-Key": options.idempotencyKey }),
      },
      body: JSON.stringify({
        userIds,
        content,
        buttonText,
        buttonUrl,
        projectId: this.projectId,
      }),
    });

    if (!response.ok) {
      throw new Error(`Sendify: Failed to send notification (${response.status}): ${response.statusText}`);
    }

    return response.json() as Promise<{
      success: boolean
      notificationId?: string
      delivery?: "queued" | "published" | "unavailable"
    }>;
  }
}

export { Sendify };