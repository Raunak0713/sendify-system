import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

const session = () => Promise.resolve({
  recipientSession: "A".repeat(43), expiresAt: Date.now() + 60_000,
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each(["session", "response body"])("recovers from a stalled history %s", async (phase) => {
  vi.useFakeTimers()
  const never = new Promise<never>(() => {})
  const fetch = vi.fn<(_url: string, _init: RequestInit) => Promise<Response>>()
  if (phase === "response body") {
    fetch.mockResolvedValueOnce({ ok: true, json: () => never } as unknown as Response)
  }
  fetch.mockImplementation(async () => Response.json({ success: true, notifications: [] }))
  vi.stubGlobal("fetch", fetch)
  const provider = vi.fn(session)
  if (phase === "session") provider.mockReturnValueOnce(never)

  render(<NotificationFeed userId="deadline" realtime={false} getRecipientSession={provider} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  await act(async () => vi.advanceTimersByTimeAsync(15_000))
  expect(screen.getAllByText("Loading notifications timed out. Please try again.").length).toBeGreaterThan(0)
  if (phase === "response body") expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true)
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry loading notifications" })))
  expect(screen.getByText("No notifications yet")).toBeDefined()
})

it("leaves a row actionable when dismissal confirmation times out", async () => {
  vi.useFakeTimers()
  const fetch = vi.fn<(_url: string, _init: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ success: true, notifications: [{ _id: "one", content: "Keep me" }] }))
    .mockReturnValueOnce(new Promise<never>(() => {}))
  vi.stubGlobal("fetch", fetch)
  render(<NotificationFeed userId="deadline" realtime={false} getRecipientSession={session} />)
  await act(async () => fireEvent.click(screen.getByRole("button", { name: /^notifications/i })))
  const dismiss = screen.getByRole("button", { name: /^Dismiss notification: / })
  fireEvent.click(dismiss)
  await act(async () => vi.advanceTimersByTimeAsync(15_000))
  expect(fetch.mock.calls[1][1].signal?.aborted).toBe(true)
  expect(screen.getByRole("alert").textContent).toContain("Confirmation timed out")
  expect(dismiss.getAttribute("aria-busy")).toBe("false")
  expect(screen.getByText("Keep me")).toBeDefined()
})
