import { randomUUID } from "node:crypto"
import { NextResponse } from "next/server"
import { logger } from "./logger"
import { isNotificationRequestId, notificationMetric } from "./notification-telemetry"

type RouteMetric = "notification_accept_latency" | "notification_history_recovery"

export async function withLogging<T extends Response>(
  operation: string,
  handler: (requestId: string) => Promise<T>,
  metricName?: RouteMetric,
): Promise<T> {
  const requestId = randomUUID()
  const start = Date.now()
  const result = await handler(requestId)
  const status = result.status
  const outcome = status < 400 ? "success" : status < 500 ? "client_error" : "service_error"
  const durationMs = Date.now() - start
  const acceptanceRequestId = result.headers.get("X-Acceptance-Request-Id") ?? undefined

  if (metricName) result.headers.set("X-Request-Id", requestId)
  logger.info({
    operation, status, outcome, durationMs,
    ...(metricName ? { requestId, metric: notificationMetric(metricName, durationMs, outcome) } : {}),
    ...(isNotificationRequestId(acceptanceRequestId) ? { acceptanceRequestId } : {}),
  })
  return result
}

/** Report only application-owned fields. Never pass upstream data. */
export function apiFailure(
  operation: string,
  code: string,
  error: string,
  status: number,
  headers?: HeadersInit,
  requestId: string = randomUUID(),
) {
  logger.error({ operation, code, requestId, status })
  const response = NextResponse.json({ success: false, error, code, requestId }, { status, headers })
  response.headers.set("X-Request-Id", requestId)
  return response
}
