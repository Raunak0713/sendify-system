import { monitorEventLoopDelay } from "node:perf_hooks"
import { getHeapStatistics } from "node:v8"

const resolutionMs = 10
const maxDurationSamples = 20_000

// Keep these equal to the alert table in the README.
export const alertThresholds = {
  minimumPublications: 5,
  failedPublicationShare: 0.05,
  eventLoopP99Ms: 250,
  minimumClosedConnections: 20,
  closedConnectionShare: 0.5,
  heapUsedShare: 0.85,
}

export type RelayAlert =
  | "publications_failing"
  | "event_loop_slow"
  | "connection_churn"
  | "subscriptions_unavailable"
  | "slow_connections"
  | "heap_pressure"

type Outcomes = Record<string, number>

function percentile(sorted: number[], rank: number) {
  return Math.round(sorted[Math.ceil(sorted.length * rank) - 1] ?? 0)
}

const megabytes = (bytes: number) => Math.round(bytes / 1024 / 1024)

/** Counts relay work between two reports. It holds totals only, never project or recipient IDs. */
export function createRelayMetrics() {
  const eventLoop = monitorEventLoopDelay({ resolution: resolutionMs })
  eventLoop.enable()
  let active = 0
  let window = emptyWindow()

  function emptyWindow() {
    return {
      startedAt: performance.now(),
      activeAtStart: active,
      opened: 0,
      closed: 0,
      unavailable: 0,
      slowClosed: 0,
      outcomes: {} as Outcomes,
      durations: [] as number[],
      intended: 0,
      offered: 0,
    }
  }

  return {
    connectionOpened() {
      active++
      window.opened++
    },
    connectionClosed() {
      active--
      window.closed++
    },
    subscriptionUnavailable() {
      window.unavailable++
    },
    /** `outcome` is "processed" or one of the relay's fixed error codes. */
    publicationFinished(outcome: string, durationMs: number) {
      window.outcomes[outcome] = (window.outcomes[outcome] ?? 0) + 1
      if (window.durations.length < maxDurationSamples) window.durations.push(durationMs)
    },
    recipientsRouted(intended: number, offered: number, slowConnectionsClosed: number) {
      window.intended += intended
      window.offered += offered
      window.slowClosed += slowConnectionsClosed
    },
    /** Describes the time since the previous report and starts the next one. */
    report() {
      const now = performance.now()
      const durations = window.durations.sort((a, b) => a - b)
      const total = Object.values(window.outcomes).reduce((sum, count) => sum + count, 0)
      const failed = (window.outcomes.RELAY_UNAVAILABLE ?? 0) + (window.outcomes.RELAY_OVERLOADED ?? 0)
      const heap = getHeapStatistics()
      const delay = (value: number) => Number.isFinite(value) ? Math.max(0, Math.round(value / 1e6 - resolutionMs)) : 0
      const eventLoopP99Ms = eventLoop.count === 0 ? 0 : delay(eventLoop.percentile(99))

      const alerts: RelayAlert[] = []
      const limits = alertThresholds
      if (total >= limits.minimumPublications && failed / total >= limits.failedPublicationShare) alerts.push("publications_failing")
      if (eventLoopP99Ms > limits.eventLoopP99Ms) alerts.push("event_loop_slow")
      if (window.closed >= limits.minimumClosedConnections &&
          window.closed >= (window.activeAtStart + window.opened) * limits.closedConnectionShare) alerts.push("connection_churn")
      if (window.unavailable > 0) alerts.push("subscriptions_unavailable")
      if (window.slowClosed > 0) alerts.push("slow_connections")
      if (heap.used_heap_size >= heap.heap_size_limit * limits.heapUsedShare) alerts.push("heap_pressure")

      const report = {
        windowMs: Math.round(now - window.startedAt),
        connections: {
          active, opened: window.opened, closed: window.closed,
          slowClosed: window.slowClosed, unavailable: window.unavailable,
        },
        publications: {
          outcomes: window.outcomes,
          durationMs: { p50: percentile(durations, 0.5), p95: percentile(durations, 0.95), max: percentile(durations, 1) },
        },
        recipients: { intended: window.intended, offered: window.offered },
        eventLoopDelayMs: { p99: eventLoopP99Ms, max: eventLoop.count === 0 ? 0 : delay(eventLoop.max) },
        memoryMb: {
          rss: megabytes(process.memoryUsage.rss()), heapUsed: megabytes(heap.used_heap_size), heapLimit: megabytes(heap.heap_size_limit),
        },
        alerts,
      }
      eventLoop.reset()
      window = emptyWindow()
      return report
    },
    stop() {
      eventLoop.disable()
    },
  }
}
