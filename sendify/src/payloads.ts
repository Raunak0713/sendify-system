import type { NotificationPayload } from "./types"

// Server-side write validation enforces the same limits. Hosts can receive older
// or unexpected records, so the feed applies the same bounds before rendering.
export const notificationIdLimit = 128
export const notificationContentLimit = 280
export const notificationActionLabelLimit = 64
export const notificationActionUrlLimit = 512
export const notificationTimestampLimit = 64
export const historyPageRecordLimit = 200
export const historyCursorLimit = 4096

export type OrderedNotification = NotificationPayload & { creationTime?: number }

const minimumTimestamp = Date.UTC(2000, 0, 1)
const maximumTimestamp = Date.UTC(2100, 0, 1)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isBoundedText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= limit
}

function withTimestamp(record: OrderedNotification, value: unknown) {
  const timestamp = typeof value === "number" ? value
    : isBoundedText(value, notificationTimestampLimit) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
      ? Date.parse(value)
      : NaN
  if (Number.isFinite(timestamp) && timestamp >= minimumTimestamp && timestamp <= maximumTimestamp) {
    record.creationTime = timestamp
    record.timestamp = new Date(timestamp).toISOString()
  }
  return record
}

export function compareNotifications(a: OrderedNotification, b: OrderedNotification) {
  const timeA = a.creationTime ?? (a.timestamp ? Date.parse(a.timestamp) : -Infinity)
  const timeB = b.creationTime ?? (b.timestamp ? Date.parse(b.timestamp) : -Infinity)
  if (timeA !== timeB) return timeA > timeB ? -1 : 1
  if (a.notificationId === b.notificationId) return 0
  return a.notificationId > b.notificationId ? -1 : 1
}

function withAction(record: OrderedNotification, buttonText: unknown, buttonUrl: unknown) {
  if (isBoundedText(buttonText, notificationActionLabelLimit)) record.buttonText = buttonText
  if (isBoundedText(buttonUrl, notificationActionUrlLimit)) record.buttonUrl = buttonUrl
  return record
}

/** Decodes one REST history record. Returns null when the record cannot be trusted. */
export function parseHistoryNotification(value: unknown): OrderedNotification | null {
  if (!isRecord(value)) return null
  const id = value._id
  const content = value.content
  if (!isBoundedText(id, notificationIdLimit) || !isBoundedText(content, notificationContentLimit)) return null
  const record: OrderedNotification = { notificationId: id, content }
  withAction(record, value.buttonText, value.buttonUrl)
  return withTimestamp(record, value._creationTime)
}

/** Decodes one relay event payload. Returns null when the payload cannot be trusted. */
export function parseLiveNotification(value: unknown): OrderedNotification | null {
  if (!isRecord(value)) return null
  const id = value.notificationId
  const content = value.content
  if (!isBoundedText(id, notificationIdLimit) || !isBoundedText(content, notificationContentLimit)) return null
  const record: OrderedNotification = { notificationId: id, content }
  withAction(record, value.buttonText, value.buttonUrl)
  return withTimestamp(record, value.timestamp)
}

/** Decodes a REST history page, rejecting a nonempty page with no usable records. */
export function parseHistoryPage(data: unknown) {
  if (!isRecord(data) || data.success !== true || !Array.isArray(data.notifications)) return null
  const bounded = data.notifications.slice(0, historyPageRecordLimit)
  const records: OrderedNotification[] = []
  for (const row of bounded) {
    const record = parseHistoryNotification(row)
    if (record) records.push(record)
  }
  if (bounded.length > 0 && records.length === 0) return null
  const cursor = isBoundedText(data.nextCursor, historyCursorLimit) ? data.nextCursor : null
  return { records, cursor, dropped: data.notifications.length - records.length }
}
