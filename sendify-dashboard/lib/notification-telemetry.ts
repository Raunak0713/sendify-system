type NotificationMetricName =
  | "notification_accept_latency"
  | "notification_queue_lag"
  | "notification_dispatch_latency"
  | "notification_history_recovery"

type NotificationMetricOutcome =
  | "success"
  | "client_error"
  | "service_error"
  | "claimed"
  | "published"
  | "relay_not_configured"
  | "relay_timeout"
  | "relay_unreachable"
  | "relay_response"

export function notificationMetric(
  name: NotificationMetricName,
  durationMs: number,
  outcome: NotificationMetricOutcome,
) {
  return { name, durationMs: Math.max(0, durationMs), dimensions: { outcome } }
}

export function isNotificationRequestId(value: string | undefined): value is string {
  return value !== undefined && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
}
