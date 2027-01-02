const minute = 60_000
const hour = 60 * minute
const day = 24 * hour
const dateOnly = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })

function startOfDay(time: number) {
  return new Date(time).setHours(0, 0, 0, 0)
}

/** "2 min ago", "3 hr ago", "Yesterday", or the date. Show the exact time beside it or in a title. */
export function formatRelativeTime(time: number, now = Date.now()) {
  const elapsed = now - time
  if (elapsed < minute) return "Just now"
  if (elapsed < hour) return `${Math.floor(elapsed / minute)} min ago`
  const days = Math.round((startOfDay(now) - startOfDay(time)) / day)
  if (days === 0) return `${Math.floor(elapsed / hour)} hr ago`
  if (days === 1) return "Yesterday"
  return dateOnly.format(time)
}
