// @vitest-environment node

import { afterEach, expect, it, vi } from "vitest"
import { Sendify } from "../Sendify"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each(["request", "acknowledgment"])("bounds a stalled send %s without retrying", async (phase) => {
  vi.useFakeTimers()
  const never = new Promise<never>(() => {})
  const fetch = vi.fn((_url: string, _init: RequestInit) => phase === "request"
    ? never : Promise.resolve({ ok: true, json: () => never }))
  vi.stubGlobal("fetch", fetch)
  const sender = new Sendify("fixture-key", "fixture-project")
  const operation = sender.sendNotifications(["fixture-user"], "Fixture", undefined, undefined, {
    idempotencyKey: "test-intent",
  })
  const rejected = expect(operation).rejects.toMatchObject({ code: "SEND_TIMEOUT", outcome: "unknown" })
  await vi.advanceTimersByTimeAsync(15_000)
  await rejected
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
  expect(fetch.mock.calls[0][1].headers).toMatchObject({ "Idempotency-Key": "test-intent" })
})

it("distinguishes cancellation before and after dispatch", async () => {
  const fetch = vi.fn((_url: string, _init: RequestInit) => new Promise<never>(() => {}))
  vi.stubGlobal("fetch", fetch)
  const sender = new Sendify("fixture-key", "fixture-project")
  const controller = new AbortController()
  const dispatched = sender.sendNotifications(["fixture-user"], "Fixture", undefined, undefined, {
    signal: controller.signal,
  })
  controller.abort()
  await expect(dispatched).rejects.toMatchObject({ code: "SEND_ABORTED", outcome: "unknown" })
  await expect(sender.sendNotifications(["fixture-user"], "Fixture", undefined, undefined, {
    signal: controller.signal,
  })).rejects.toMatchObject({ code: "SEND_ABORTED", outcome: "not_sent" })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
})
