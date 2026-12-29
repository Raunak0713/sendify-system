/**
 * Minimal structured logger.
 *
 * Use instead of raw console.log/error so we can:
 *   - Filter by level in production
 *   - Add structured metadata later
 *   - Swap in a remote logger (Sentry, DataDog, etc.) without touching every call site
 *
 * Levels (ascending severity): debug → info → warn → error
 */

const LEVEL = (process.env.LOG_LEVEL || "info").toLowerCase()
const LEVELS = ["debug", "info", "warn", "error"] as const

function shouldLog(level: (typeof LEVELS)[number]): boolean {
  return LEVELS.indexOf(level) >= LEVELS.indexOf(LEVEL as any)
}

function prefix(level: string): string {
  return `[${level.toUpperCase()}]`
}

export const logger = {
  debug(...args: unknown[]) {
    if (shouldLog("debug")) console.debug(prefix("debug"), ...args)
  },
  info(...args: unknown[]) {
    if (shouldLog("info")) console.info(prefix("info"), ...args)
  },
  warn(...args: unknown[]) {
    if (shouldLog("warn")) console.warn(prefix("warn"), ...args)
  },
  error(...args: unknown[]) {
    if (shouldLog("error")) console.error(prefix("error"), ...args)
  },
}
