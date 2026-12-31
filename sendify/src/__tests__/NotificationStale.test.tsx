import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

vi.mock("../hooks/useNotificationSocket", () => ({
  useNotificationSocket: () => () => {},
}))

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

function activeHistory() {
  return Response.json({
    success: true,
    notifications: [{ _id: "active", content: "Active account row" }],
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it("ignores a superseded session's successful history", async () => {
  let finishSuperseded!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishSuperseded = resolve }))
    .mockResolvedValueOnce(activeHistory())
  vi.stubGlobal("fetch", fetchHistory)

  const view = render(<NotificationFeed userId="old-account" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1))

  view.rerender(<NotificationFeed userId="active-account" getRecipientSession={session} />)
  expect(await screen.findByText("Active account row")).toBeDefined()
  expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()

  await act(async () => {
    finishSuperseded(Response.json({
      success: true,
      notifications: [{ _id: "stale", content: "Stale account row" }],
    }))
  })
  expect(screen.queryByText("Stale account row")).toBeNull()
  expect(screen.getByText("Active account row")).toBeDefined()
  expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()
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

  view.rerender(<NotificationFeed userId="active-account" getRecipientSession={session} />)
  expect(await screen.findByText("Active account row")).toBeDefined()

  await act(async () => {
    failSuperseded(new Error("Stale history failure"))
  })
  expect(screen.queryByText("Unable to load notifications. Please try again.")).toBeNull()
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.getByText("Active account row")).toBeDefined()
  expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()
})
