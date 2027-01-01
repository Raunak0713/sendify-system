import type { NotificationPayload } from "./types"

// Server-side write validation enforces the same limits. Hosts can receive older
// or unexpected records, so the feed applies the same bounds before rendering.
export const notificationIdLimit = 128
export const notificationContentLimit = 280
export const notificationActionLabelLimit = 64
export const notificationActionUrlLimit = 512
export const notificationTimestampLimit = 64
export const historyPageRecordLimit = 200
export const historyCursorLimit = 512

const minimumTimestamp = Date.UTC(2000, 0, 1)
const maximumTimestamp = Date.UTC(2100, 0, 1)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isBoundedText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= limit
}

function formatTimestamp(value: unknown): string | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < minimumTimestamp || value > maximumTimestamp) return undefined
    return new Date(value).toISOString()
  }
  if (isBoundedText(value, notificationTimestampLimit)) {
    const parsed = Date.parse(value)
    if (!Number.isFinite(parsed) || parsed < minimumTimestamp || parsed > maximumTimestamp) return undefined
    return new Date(parsed).toISOString()
  }
  return undefined
}

function withAction(record: NotificationPayload, buttonText: unknown, buttonUrl: unknown) {
  if (isBoundedText(buttonText, notificationActionLabelLimit)) record.buttonText = buttonText
  if (isBoundedText(buttonUrl, notificationActionUrlLimit)) record.buttonUrl = buttonUrl
  return record
}

/** Decodes one REST history record. Returns null when the record cannot be trusted. */
export function parseHistoryNotification(value: unknown): NotificationPayload | null {
  if (!isRecord(value)) return null
  const id = value._id
  const content = value.content
  if (!isBoundedText(id, notificationIdLimit) || !isBoundedText(content, notificationContentLimit)) return null
  const record: NotificationPayload = { notificationId: id, content }
  withAction(record, value.buttonText, value.buttonUrl)
  const timestamp = formatTimestamp(value._creationTime)
  if (timestamp) record.timestamp = timestamp
  return record
}

/** Decodes one relay event payload. Returns null when the payload cannot be trusted. */
export function parseLiveNotification(value: unknown): NotificationPayload | null {
  if (!isRecord(value)) return null
  const id = value.notificationId
  const content = value.content
  if (!isBoundedText(id, notificationIdLimit) || !isBoundedText(content, notificationContentLimit)) return null
  const record: NotificationPayload = { notificationId: id, content }
  withAction(record, value.buttonText, value.buttonUrl)
  const timestamp = formatTimestamp(value.timestamp)
  if (timestamp) record.timestamp = timestamp
  return record
}

/** Decodes a REST history page, rejecting a nonempty page with no usable records. */
export function parseHistoryPage(data: unknown) {
  if (!isRecord(data) || data.success !== true || !Array.isArray(data.notifications)) return null
  const bounded = data.notifications.slice(0, historyPageRecordLimit)
  const records: NotificationPayload[] = []
  for (const row of bounded) {
    const record = parseHistoryNotification(row)
    if (record) records.push(record)
  }
  if (bounded.length > 0 && records.length === 0) return null
  const cursor = isBoundedText(data.nextCursor, historyCursorLimit) ? data.nextCursor : null
  return { records, cursor, dropped: data.notifications.length - records.length }
}
