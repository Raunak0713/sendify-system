import { randomUUID } from "node:crypto"
import { NextResponse } from "next/server"
import { logger } from "./logger"

export async function withLogging<T>(operation: string, handler: () => Promise<T>): Promise<T> {
  const start = Date.now()
  const result = await handler()
  logger.info({ operation, durationMs: Date.now() - start })
  return result
}

/** Report only application-owned fields. Never pass upstream data. */
export function apiFailure(operation: string, code: string, error: string, status: number, headers?: HeadersInit) {
  const requestId = randomUUID()
  logger.error({ operation, code, requestId, status })
  return NextResponse.json({ success: false, error, code, requestId }, { status, headers })
}
