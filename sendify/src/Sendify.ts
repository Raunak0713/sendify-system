export type SendifyConfig = {
  /** Base URL for the REST API. Defaults to https://sendify.100xbuild.com */
  baseUrl?: string
  /** Allow plain HTTP to a loopback host for local development. */
  allowInsecureLoopback?: boolean
}

export type SendNotificationOptions = {
  /** Reuse this project-scoped key when retrying the same send after an uncertain outcome. */
  idempotencyKey?: string
}

type SendAcceptance = {
  success: true
  notificationId: string
  delivery: "queued" | "published" | "unavailable"
}

class InvalidSendResponseError extends Error {
  readonly code = "INVALID_SEND_RESPONSE"

  constructor() {
    super("Sendify: The response did not confirm notification acceptance");
  }
}

function isSendAcceptance(value: unknown): value is SendAcceptance {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { success, notificationId, delivery } = value as Record<string, unknown>;
  return success === true &&
    typeof notificationId === "string" && notificationId.trim().length > 0 &&
    (delivery === "queued" || delivery === "published" || delivery === "unavailable");
}

const defaultBaseUrl = "https://sendify.100xbuild.com";
const loopbackHostnames = new Set(["localhost", "127.0.0.1", "[::1]"]);

function resolveBaseUrl(baseUrl: string | undefined, allowInsecureLoopback: boolean) {
  if (baseUrl === undefined) return defaultBaseUrl;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("Sendify: baseUrl must be an absolute URL");
  }
  if (url.username || url.password) throw new Error("Sendify: baseUrl must not include credentials");
  if (url.hash) throw new Error("Sendify: baseUrl must not include a fragment");
  if (url.search) throw new Error("Sendify: baseUrl must not include a query string");
  const loopback = loopbackHostnames.has(url.hostname.toLowerCase());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && allowInsecureLoopback)) {
    throw new Error("Sendify: baseUrl must use https. Pass allowInsecureLoopback to use plain HTTP with a loopback host");
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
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
    this.baseUrl = resolveBaseUrl(config?.baseUrl, config?.allowInsecureLoopback === true);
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

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new InvalidSendResponseError();
    }

    if (!isSendAcceptance(body)) throw new InvalidSendResponseError();
    return body;
  }
}

export { Sendify };
