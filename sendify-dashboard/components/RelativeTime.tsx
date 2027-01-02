import { formatRelativeTime } from "../lib/relative-time"

export function RelativeTime({ time, className }: { time: number; className?: string }) {
  const date = new Date(time)
  return (
    <time
      dateTime={date.toISOString()}
      title={date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
      className={className}
    >
      {formatRelativeTime(time)}
    </time>
  )
}
