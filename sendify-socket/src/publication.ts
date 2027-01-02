// Increase this when a publication or live event changes incompatibly.
export const PUBLICATION_SCHEMA_VERSION = 1

export type Publication = {
  outboxId: string
  attempt: number
  projectId: string
  notificationId: string
  userIds: string[]
  content: string
  timestamp?: number
  buttonText?: string
  buttonUrl?: string
}

export const MAX_PUBLICATION_RECIPIENTS = 100
const ENTITY_ID_LIMIT = 128
const RECIPIENT_ID_LIMIT = 256
const CONTENT_LIMIT = 280
const ACTION_LABEL_LIMIT = 64
const ACTION_URL_LIMIT = 512
const MAX_DATE_MS = 8.64e15

function isBoundedText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit && value.trim().length > 0
}

function isOptionalText(value: unknown, limit: number): value is string | undefined {
  return value === undefined || typeof value === "string" && value.length <= limit
}

// Match the authoritative send policy in sendify-dashboard/lib/validations.ts.
function isNotificationActionUrl(value: string) {
  if (!/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value) || /[\s\\]/.test(value)) return false
  try {
    const url = new URL(value)
    return Boolean(url.hostname && !url.username && !url.password)
  } catch {
    return false
  }
}

export function parsePublication(body: unknown): Publication | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null
  // Publishers released before versioning omit the field and use version 1.
  const { schemaVersion = PUBLICATION_SCHEMA_VERSION, outboxId, attempt, projectId, notificationId, userIds, content, timestamp, buttonText, buttonUrl } =
    body as Record<string, unknown>
  if (schemaVersion !== PUBLICATION_SCHEMA_VERSION || !isBoundedText(outboxId, ENTITY_ID_LIMIT) ||
      typeof attempt !== "number" || !Number.isSafeInteger(attempt) || attempt < 1 ||
      !isBoundedText(projectId, ENTITY_ID_LIMIT) || !isBoundedText(notificationId, ENTITY_ID_LIMIT) ||
      !isBoundedText(content, CONTENT_LIMIT) ||
      !Array.isArray(userIds) || userIds.length === 0 || userIds.length > MAX_PUBLICATION_RECIPIENTS ||
      !userIds.every((id): id is string => isBoundedText(id, RECIPIENT_ID_LIMIT)) ||
      (timestamp !== undefined && (typeof timestamp !== "number" || !Number.isFinite(timestamp) ||
        timestamp < 0 || timestamp > MAX_DATE_MS)) ||
      !isOptionalText(buttonText, ACTION_LABEL_LIMIT) || !isOptionalText(buttonUrl, ACTION_URL_LIMIT)) return null

  const actionLabel = buttonText?.trim()
  const actionUrl = buttonUrl?.trim()
  if (Boolean(actionLabel) !== Boolean(actionUrl) || (actionUrl && !isNotificationActionUrl(actionUrl))) return null

  // Keep the original values for the durable claim comparison. Recipient IDs
  // are opaque: remove only exact duplicates, keeping first-seen order.
  return {
    outboxId, attempt, projectId, notificationId, userIds: [...new Set(userIds)], content, timestamp, buttonText, buttonUrl,
  }
}

export type NotificationEvent = ReturnType<typeof toNotificationEvent>

export function toNotificationEvent({ notificationId, content, buttonText, buttonUrl, timestamp }: Publication) {
  return { schemaVersion: PUBLICATION_SCHEMA_VERSION, notificationId, content, buttonText, buttonUrl, timestamp }
}
