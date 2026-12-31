import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

type MockSocket = {
  handlers: Record<string, (payload?: unknown) => void>
  connect: () => void
  disconnect: () => void
}

const sockets = vi.hoisted(() => [] as MockSocket[])

vi.mock("socket.io-client", () => ({
  io: (_url: string, options: { auth: (callback: (data: unknown) => void) => void }) => {
    const socket: MockSocket = {
      handlers: {},
      connect: vi.fn(() => options.auth(() => {})),
      disconnect: vi.fn(),
    }
    sockets.push(socket)
    return {
      ...socket,
      on: (event: string, handler: (payload?: unknown) => void) => { socket.handlers[event] = handler },
      active: false,
    }
  },
}))

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

const activeSession = async () => ({
  recipientSession: "B".repeat(43),
  expiresAt: Date.now() + 60_000,
})

function activeHistory() {
  return Response.json({
    success: true,
    notifications: [{ _id: "active", content: "Active account row" }],
  })
}

afterEach(() => {
  sockets.length = 0
  vi.unstubAllGlobals()
})

it("keeps the active account's loading state, rows, and count through stale callbacks", async () => {
  let finishSuperseded!: (response: Response) => void
  let finishActive!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishSuperseded = resolve }))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishActive = resolve }))
  vi.stubGlobal("fetch", fetchHistory)

  const view = render(<NotificationFeed userId="old-account" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))
  const oldSocket = sockets[0]

  view.rerender(<NotificationFeed userId="active-account" getRecipientSession={activeSession} />)
  await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(2))
  expect(fetchHistory.mock.calls[0][1].signal.aborted).toBe(true)
  expect(fetchHistory.mock.calls[1][1].headers.Authorization).toBe(`Bearer ${"B".repeat(43)}`)
  expect(oldSocket.disconnect).toHaveBeenCalledOnce()

  await act(async () => {
    oldSocket.handlers["new-notification"]({ notificationId: "stale", content: "Stale relay row" })
    oldSocket.handlers.connect()
  })
  expect(screen.getByRole("button", { name: "Notifications (0 notifications)" })).toBeDefined()
  const dialog = screen.getByRole("dialog", { name: "Notifications" })
  expect(dialog.querySelector('[aria-busy="true"]')).toBeTruthy()
  expect(screen.queryByRole("alert")).toBeNull()
  expect(fetchHistory).toHaveBeenCalledTimes(2)

  await act(async () => finishActive(activeHistory()))
  await act(async () => {
    finishSuperseded(Response.json({
      success: true,
      notifications: [{ _id: "stale", content: "Stale account row" }],
    }))
    oldSocket.handlers["new-notification"]({ notificationId: "another-stale", content: "Late relay row" })
  })

  const list = screen.getByRole("list", { name: "Notifications" })
  expect(within(list).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Active account row"])
  expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()
  expect(dialog.querySelector('[aria-busy="true"]')).toBeNull()
  expect(screen.queryByRole("alert")).toBeNull()

  await act(async () => {
    sockets[1].handlers["new-notification"]({ notificationId: "live", content: "Active relay row" })
  })
  expect(within(list).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    "Active relay row",
    "Active account row",
  ])
  expect(screen.getByRole("button", { name: "Notifications (2 notifications)" })).toBeDefined()
})

it("ignores a superseded session's failed history", async () => {
  let failSuperseded!: (error: Error) => void
  const fetchHistory = vi.fn()
    .mockReturnValueOnce(new Promise<Response>((_resolve, reject) => { failSuperseded = reject }))
    .mockResolvedValueOnce(activeHistory())
  vi.stubGlobal("fetch", fetchHistory)

  const view = render(<NotificationFeed userId="old-account" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))

  view.rerender(<NotificationFeed userId="active-account" getRecipientSession={activeSession} />)
  expect(await screen.findByText("Active account row")).toBeDefined()

  await act(async () => {
    failSuperseded(new Error("Stale history failure"))
  })
  expect(screen.queryByText("Unable to load notifications. Please try again.")).toBeNull()
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.getByText("Active account row")).toBeDefined()
  expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()
})

it("aborts pending history and disconnects on unmount even if responses and callbacks still arrive", async () => {
  let finishHistory!: (response: Response) => void
  const fetchHistory = vi.fn<typeof fetch>(() => new Promise<Response>((resolve) => { finishHistory = resolve }))
  vi.stubGlobal("fetch", fetchHistory)

  const view = render(<NotificationFeed userId="unmounting" getRecipientSession={session} />)
  await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))
  const socket = sockets[0]
  view.unmount()

  expect(fetchHistory.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(socket.disconnect).toHaveBeenCalledOnce()

  const lateResponse = activeHistory()
  const readBody = vi.spyOn(lateResponse, "json")
  await act(async () => {
    finishHistory(lateResponse)
    socket.handlers["new-notification"]({ notificationId: "late", content: "Late relay row" })
    socket.handlers.connect()
    socket.handlers.disconnect("io server disconnect")
  })

  expect(readBody).not.toHaveBeenCalled()
  expect(socket.connect).toHaveBeenCalledOnce()
  expect(fetchHistory).toHaveBeenCalledTimes(1)
})
