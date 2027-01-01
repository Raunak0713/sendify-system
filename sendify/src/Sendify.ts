import { RequestInterrupted, withRequestDeadline } from "./requestDeadline";
import { readRequestId, responseError, SendifySendError } from "./sendError";

export type SendifyConfig = {
  /** Base URL for the REST API. Defaults to https://sendify.100xbuild.com */
  baseUrl?: string
  /** Allow plain HTTP to a loopback host for local development. */
  allowInsecureLoopback?: boolean
}

export type SendNotificationOptions = {
  /** Reuse this project-scoped key when retrying the same send after an uncertain outcome. */
  idempotencyKey?: string
  /** Cancel the send or stop waiting for its acknowledgment. */
  signal?: AbortSignal
}

export type SendNotificationResult = {
  success: true
  /** Correlates the durable acceptance across repeated attempts when available. */
  requestId?: string
  notificationId?: string
  delivery?: "queued" | "published" | "unavailable"
}

function invalidSendResponse(requestId?: string) {
  return new SendifySendError("Invalid send response", "INVALID_SEND_RESPONSE", "unknown", "same_idempotency_key", requestId);
}

function isAcceptedSend(value: unknown): value is SendNotificationResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return result.success === true &&
    (result.notificationId === undefined ||
      (typeof result.notificationId === "string" && result.notificationId.trim().length > 0)) &&
    (result.delivery === undefined || result.delivery === "queued" ||
      result.delivery === "published" || result.delivery === "unavailable");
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
  ): Promise<SendNotificationResult> {
    if (!userIds.length) {
      throw new SendifySendError("userIds must be a non-empty array", "INVALID_SEND", "not_sent", "never");
    }
    if (!content) {
      throw new SendifySendError("content is required", "INVALID_SEND", "not_sent", "never");
    }

    let started = false;
    let requestId: string | undefined;
    try {
      return await withRequestDeadline(async (signal) => {
        started = true;
        const response = await fetch(`${this.baseUrl}/api/v1/send-notifications`, {
          method: "POST",
          signal,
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

        requestId = readRequestId(response.headers?.get("X-Request-Id"));
        let result: unknown;
        // Only the conflict code is needed from an HTTP error body.
        if (response.ok || response.status === 409) {
          try {
            result = await response.json();
          } catch (error) {
            if (signal.aborted) throw error;
            if (response.ok) throw invalidSendResponse(requestId);
          }
        }

        if (!response.ok) throw responseError(response, result, requestId);
        if (typeof result === "object" && result !== null && "success" in result && result.success === false) {
          throw new SendifySendError("Notification was rejected", "SEND_REJECTED", "not_sent", "never", requestId);
        }
        if (!isAcceptedSend(result)) throw invalidSendResponse(requestId);
        const { requestId: _unverifiedRequestId, ...receipt } = result;
        const acceptanceRequestId = readRequestId(response.headers?.get("X-Acceptance-Request-Id"));
        return acceptanceRequestId ? { ...receipt, requestId: acceptanceRequestId } : receipt;
      }, options?.signal);
    } catch (error) {
      if (error instanceof SendifySendError) throw error;
      const outcome = started ? "unknown" : "not_sent";
      const retry = started ? "same_idempotency_key" : "allowed";
      if (error instanceof RequestInterrupted) {
        const detail = started ? "The send outcome is unknown." : "No request was sent.";
        throw new SendifySendError(`${error.message}. ${detail}`,
          error.kind === "timeout" ? "SEND_TIMEOUT" : "SEND_ABORTED", outcome, retry, requestId);
      }
      throw new SendifySendError("Could not complete the send request", "SEND_NETWORK_ERROR", outcome, retry, requestId);
    }
  }
}

export { Sendify };
