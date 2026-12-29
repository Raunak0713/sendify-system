/**
 * Lightweight API request/response logger.
 * Wraps route handlers with timing and structured logging.
 */

import { logger } from "./logger"

export function withLogging<T>(
  handlerName: string,
  handler: () => Promise<T>,
): Promise<T> {
  const start = Date.now()
  return handler()
    .then((result) => {
      const duration = Date.now() - start
      logger.info(`${handlerName} — ${duration}ms`)
      return result
    })
    .catch((error) => {
      const duration = Date.now() - start
      logger.error(`${handlerName} failed after ${duration}ms: ${error instanceof Error ? error.message : error}`)
      throw error
    })
}
