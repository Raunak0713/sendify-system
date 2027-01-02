import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

const socketHandlers = vi.hoisted(() => ({}) as Record<string, (...args: unknown[]) => void>)

vi.mock("socket.io-client", () => ({
  io: (_url: string, options: { auth: (callback: (data: unknown) => void) => void }) => ({
    connect: () => options.auth(() => {}),
    on: (event: string, handler: (...args: unknown[]) => void) => { socketHandlers[event] = handler },
    removeAllListeners: () => {},
    disconnect: () => {},
    active: true,
  }),
}))

const sentinel = "SENTINEL-https://user:secret@internal.example.test/?key=sk_live"
const requestId = "3f0c5a52-8f5e-4d6c-9a55-0d2f6a1b7c3e"
const token = "S".repeat(43)
const session = async () => ({ recipientSession: token, expiresAt: Date.now() + 60_000 })
const failure = (status: number, id: string) =>
  Response.json({ error: sentinel, stack: sentinel }, { status, statusText: "SENTINEL", headers: { "X-Request-Id": id } })

const levels = ["log", "info", "warn", "error", "debug"] as const
beforeEach(() => {
  for (const level of levels) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function expectNoDisclosure(onError: ReturnType<typeof vi.fn>) {
  for (const text of [document.documentElement.outerHTML, JSON.stringify(onError.mock.calls)]) {
    expect(text).not.toContain("SENTINEL")
    expect(text).not.toContain(token)
  }
  for (const level of levels) expect(console[level]).not.toHaveBeenCalled()
}

it("shows recovery steps and reports safe codes without the failure's own text", async () => {
  const onError = vi.fn()
  const fetchFeed = vi.fn()
    .mockRejectedValueOnce(new TypeError(sentinel))
    .mockResolvedValueOnce(failure(503, requestId))
    .mockResolvedValueOnce(Response.json({
      success: true, notifications: [{ _id: "row", content: "Order shipped" }], nextCursor: "older",
    }))
    .mockResolvedValueOnce(failure(500, sentinel))
    .mockResolvedValueOnce(new Response(sentinel, { status: 200 }))
  vi.stubGlobal("fetch", fetchFeed)
  render(<NotificationFeed userId="redaction" getRecipientSession={session} onError={onError} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  const panel = screen.getByRole("dialog")
  const retry = () => fireEvent.click(within(panel).getByRole("button", { name: "Retry loading notifications" }))

  expect(await within(panel).findByText("Unable to load notifications. Please try again.")).toBeDefined()
  act(() => socketHandlers.connect_error(Object.assign(new Error(sentinel), { data: { code: sentinel } })))
  expect(within(panel).getByText("Live updates temporarily offline")).toBeDefined()
  expectNoDisclosure(onError)

  retry()
  await waitFor(() => expect(onError).toHaveBeenCalledTimes(2))
  await within(panel).findByText("Unable to load notifications. Please try again.")
  expectNoDisclosure(onError)

  retry()
  await within(panel).findByText("Order shipped")
  fireEvent.click(within(panel).getByRole("button", { name: "Load older notifications" }))
  expect((await within(panel).findByRole("alert")).textContent).toBe("Unable to load older notifications. Please try again.")
  fireEvent.click(within(panel).getByRole("button", { name: /^Dismiss notification/ }))
  expect(await within(panel).findByText("Unable to dismiss the notification. Please try again.")).toBeDefined()
  expectNoDisclosure(onError)

  expect(onError.mock.calls.map(([error]) => error)).toEqual([
    { code: "historyFailed" },
    { code: "historyFailed", status: 503, requestId },
    { code: "olderHistoryFailed", status: 500 },
    { code: "dismissalFailed", status: 200 },
  ])
})

it("reports a failing session provider as an unavailable session", async () => {
  const onError = vi.fn()
  vi.stubGlobal("fetch", vi.fn())
  render(
    <NotificationFeed
      userId="redaction" baseUrl="" realtime={false} onError={onError}
      getRecipientSession={async () => { throw new Error(sentinel) }}
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  expect((await screen.findAllByText("Your notification session is unavailable or expired.")).length).toBeGreaterThan(0)
  expect(onError.mock.calls).toEqual([[{ code: "sessionUnavailable" }]])
  expectNoDisclosure(onError)
})
