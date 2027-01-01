import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

type RelayListener = (...args: unknown[]) => void

type RelayFixture = {
  callbacks: Map<string, RelayListener>
  authorize: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}

const sockets = vi.hoisted(() => [] as RelayFixture[])

vi.mock("socket.io-client", () => ({
  io: (_url: string, { auth }: { auth: (cb: RelayListener) => void }) => {
    const fixture = {
      callbacks: new Map<string, RelayListener>(),
      authorize: vi.fn(),
      disconnect: vi.fn(),
    }
    sockets.push(fixture)
    return {
      connect: () => auth(fixture.authorize),
      on: (event: string, listener: RelayListener) => fixture.callbacks.set(event, listener),
      removeAllListeners: () => fixture.callbacks.clear(),
      disconnect: fixture.disconnect,
    }
  },
}))

const oldToken = "A".repeat(43)
const activeToken = "B".repeat(43)
const oldSession = async () => ({ recipientSession: oldToken, expiresAt: Date.now() + 60_000 })
const activeSession = async () => ({ recipientSession: activeToken, expiresAt: Date.now() + 60_000 })

function deferredHistory() {
  let resolve!: (response: Response) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<Response>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

function history(id: string, content: string) {
  return Response.json({ success: true, notifications: [{ _id: id, content }] })
}

afterEach(() => {
  sockets.length = 0
  vi.unstubAllGlobals()
})

it.each(["resolves", "rejects"])(
  "ignores old account work when superseded history %s after the active response",
  async (outcome) => {
    const oldHistory = deferredHistory()
    const activeHistory = deferredHistory()
    const fetchHistory = vi.fn<typeof fetch>()
      .mockReturnValueOnce(oldHistory.promise)
      .mockReturnValueOnce(activeHistory.promise)
    vi.stubGlobal("fetch", fetchHistory)

    const view = render(<NotificationFeed userId="old-account" getRecipientSession={oldSession} />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))

    const [oldRelay] = sockets
    const deliverOld = oldRelay.callbacks.get("new-notification")!
    const connectOld = oldRelay.callbacks.get("connect")!
    const [, oldRequest] = fetchHistory.mock.calls[0]
    expect(new Headers(oldRequest?.headers).get("Authorization")).toBe(`Bearer ${oldToken}`)
    expect(oldRelay.authorize).toHaveBeenCalledWith({ recipientSession: oldToken })

    view.rerender(<NotificationFeed userId="active-account" getRecipientSession={activeSession} />)
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2))
    const [, activeRelay] = sockets
    const [, activeRequest] = fetchHistory.mock.calls[1]
    expect(oldRequest?.signal?.aborted).toBe(true)
    expect(activeRequest?.signal?.aborted).toBe(false)
    expect(new Headers(activeRequest?.headers).get("Authorization")).toBe(`Bearer ${activeToken}`)
    expect(oldRelay.disconnect).toHaveBeenCalledOnce()
    expect(oldRelay.callbacks.size).toBe(0)
    expect(activeRelay.authorize).toHaveBeenCalledWith({ recipientSession: activeToken })

    const dialog = screen.getByRole("dialog", { name: "Notifications" })
    await act(async () => {
      deliverOld({ notificationId: "old-live", content: "Old live row" })
      connectOld()
    })
    expect(within(dialog).getByText("Loading notifications…")).toBeDefined()
    expect(screen.getByRole("button", { name: "Notifications (0 notifications)" })).toBeDefined()
    expect(fetchHistory).toHaveBeenCalledTimes(2)

    await act(async () => activeHistory.resolve(history("active", "Active account row")))
    await act(async () => {
      if (outcome === "resolves") oldHistory.resolve(history("stale", "Stale account row"))
      else oldHistory.reject(new Error("Stale history failure"))
      deliverOld({ notificationId: "old-live", content: "Old live row" })
      activeRelay.callbacks.get("new-notification")?.({ notificationId: "active-live", content: "Active live row" })
    })

    const rows = within(screen.getByRole("list", { name: "Notifications" })).getAllByRole("listitem")
    expect(rows.map((row) => row.querySelector("p")?.textContent)).toEqual(["Active live row", "Active account row"])
    expect(screen.getByRole("button", { name: "Notifications (2 notifications)" })).toBeDefined()
    expect(within(dialog).queryByText("Loading notifications…")).toBeNull()
    expect(within(dialog).queryByText("Unable to load notifications. Please try again.")).toBeNull()
    expect(within(dialog).queryByRole("alert")).toBeNull()
  },
)

it("aborts pending history and disconnects the relay on unmount", async () => {
  const pending = deferredHistory()
  const fetchHistory = vi.fn<typeof fetch>().mockReturnValueOnce(pending.promise)
  vi.stubGlobal("fetch", fetchHistory)

  const view = render(<NotificationFeed userId="active-account" getRecipientSession={activeSession} />)
  await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))
  const [, request] = fetchHistory.mock.calls[0]
  const [relay] = sockets
  const deliverLate = relay.callbacks.get("new-notification")!
  const connectLate = relay.callbacks.get("connect")!
  expect(request?.signal?.aborted).toBe(false)
  expect(relay.authorize).toHaveBeenCalledWith({ recipientSession: activeToken })

  view.unmount()
  expect(request?.signal?.aborted).toBe(true)
  expect(relay.disconnect).toHaveBeenCalledOnce()
  expect(relay.callbacks.size).toBe(0)

  const response = history("late", "Late account row")
  const decode = vi.spyOn(response, "json")
  await act(async () => {
    pending.resolve(response)
    deliverLate({ notificationId: "late-live", content: "Late live row" })
    connectLate()
  })

  expect(decode).not.toHaveBeenCalled()
  expect(fetchHistory).toHaveBeenCalledTimes(1)
})
