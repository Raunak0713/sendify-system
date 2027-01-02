import { createContext, useContext } from "react"

export type NotificationFeedMessages = {
  /** Panel heading, and the accessible name of the panel and its list. */
  title: string
  /** Accessible name of the bell. */
  bell: (count: number) => string
  /** Short count shown on the bell. Screen readers use `bell` instead. */
  badge: (count: number) => string
  close: string
  listRegion: string
  loading: string
  emptyTitle: string
  emptyDescription: string
  errorTitle: string
  retry: string
  /** Accessible name of the retry button. */
  retryLabel: string
  dismiss: (notification: { content: string }) => string
  /** Accessible name of an action link. Start it with `label`, which is the visible text. */
  openAction: (notification: { label: string; content: string }) => string
  /** How long ago a notification was sent. `now` advances while the panel is open. */
  sentAt: (times: { date: Date; now: Date }) => string
  /** Read before a notification that arrived since the panel was last closed. */
  newArrival: string
  loadOlder: string
  loadingOlder: string
  backToNewest: string
  /** Screen reader announcement for new live notifications. */
  arrivals: (count: number) => string
  arrivalsRegion: string
  connectionRegion: string
  liveConnecting: string
  liveSynchronizing: string
  liveOn: string
  liveOffline: string
  liveExpired: string
  reconnect: string
  sessionUnavailable: string
  historyFailed: string
  historyTimedOut: string
  olderHistoryFailed: string
  olderHistoryTimedOut: string
  dismissalFailed: string
  dismissalTimedOut: string
  /** Footer text. `{brand}` marks where the Sendify name appears. */
  footer: string
}

/** The feed reports failures only as one of these codes, never as caught error text. */
export type NotificationFeedErrorCode =
  | "sessionUnavailable"
  | "historyFailed"
  | "historyTimedOut"
  | "olderHistoryFailed"
  | "olderHistoryTimedOut"
  | "dismissalFailed"
  | "dismissalTimedOut"

/** A failure the host can log. It never holds credentials, URLs, notification text, or caught errors. */
export type NotificationFeedError = {
  code: NotificationFeedErrorCode
  /** HTTP status, when the API answered. */
  status?: number
  /** Matches the API's own log entry, when the API supplied one. */
  requestId?: string
}

const numbers = new Intl.NumberFormat("en")
const calendarDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })

function sentAt({ date, now }: { date: Date; now: Date }) {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000)
  if (minutes < 1) return "Just now"
  if (minutes < 60) return `${minutes} min ago`
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  if (date.getTime() >= startOfToday) return `${Math.floor(minutes / 60)} hr ago`
  const startOfYesterday = new Date(startOfToday)
  startOfYesterday.setDate(startOfYesterday.getDate() - 1)
  return date >= startOfYesterday ? "Yesterday" : calendarDay.format(date)
}

export const defaultMessages: NotificationFeedMessages = {
  title: "Notifications",
  bell: (count) => `Notifications (${numbers.format(count)} ${count === 1 ? "notification" : "notifications"})`,
  badge: (count) => count > 9 ? "9+" : String(count),
  close: "Close notifications",
  listRegion: "Notifications list",
  loading: "Loading notifications…",
  emptyTitle: "No notifications yet",
  emptyDescription: "We'll notify you when something magical happens",
  errorTitle: "Failed to load notifications",
  retry: "Retry",
  retryLabel: "Retry loading notifications",
  dismiss: ({ content }) => `Dismiss notification: ${content}`,
  openAction: ({ label, content }) => `${label}: ${content} (opens in a new tab)`,
  sentAt,
  newArrival: "New",
  loadOlder: "Load older notifications",
  loadingOlder: "Loading older notifications…",
  backToNewest: "Back to newest notifications",
  arrivals: (count) => count === 1 ? "New notification" : `${count} new notifications`,
  arrivalsRegion: "Incoming notifications",
  connectionRegion: "Live notification connection",
  liveConnecting: "Connecting to live updates",
  liveSynchronizing: "Syncing live updates",
  liveOn: "Live updates on",
  liveOffline: "Live updates temporarily offline",
  liveExpired: "Notification session expired or unavailable. Sign in to reconnect.",
  reconnect: "Reconnect live updates",
  sessionUnavailable: "Your notification session is unavailable or expired.",
  historyFailed: "Unable to load notifications. Please try again.",
  historyTimedOut: "Loading notifications timed out. Please try again.",
  olderHistoryFailed: "Unable to load older notifications. Please try again.",
  olderHistoryTimedOut: "Loading older notifications timed out. Please try again.",
  dismissalFailed: "Unable to dismiss the notification. Please try again.",
  dismissalTimedOut: "Confirmation timed out. Try dismissing again or reload to check.",
  footer: "Powered with {brand}",
}

/** Fills every message the host leaves out, or sets to undefined, with the English default. */
export function resolveMessages(messages?: Partial<NotificationFeedMessages>): NotificationFeedMessages {
  if (!messages) return defaultMessages
  const provided = Object.entries(messages).filter(([, message]) => message !== undefined)
  return { ...defaultMessages, ...Object.fromEntries(provided) }
}

export const MessagesContext = createContext(defaultMessages)
export const useMessages = () => useContext(MessagesContext)
