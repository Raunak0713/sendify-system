import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

vi.mock("../hooks/useNotificationSocket", () => ({
  useNotificationSocket: () => () => {},
}))

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it("clears the previous account's rows, count, and errors as soon as the identity changes", async () => {
  let finishSecondAccount!: (response: Response) => void
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(Response.json({
      success: true,
      notifications: [
        { _id: "a-1", content: "First account row" },
        { _id: "a-2", content: "Second account row" },
      ],
    }))
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockReturnValueOnce(new Promise<Response>((resolve) => { finishSecondAccount = resolve }))
  vi.stubGlobal("fetch", fetchHistory)

  const view = render(<NotificationFeed userId="first-account" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  expect(await screen.findByText("First account row")).toBeDefined()
  expect(screen.getByRole("button", { name: "Notifications (2 notifications)" })).toBeDefined()

  fireEvent.click(screen.getAllByRole("button", { name: /^Dismiss notification: / })[0])
  expect((await screen.findByRole("alert")).textContent).toContain("Unable to dismiss")

  await act(async () => {
    view.rerender(<NotificationFeed userId="second-account" getRecipientSession={session} />)
  })

  // Nothing from the first account survives the identity change, even though the
  // next history response is still pending.
  expect(screen.getByRole("button", { name: "Notifications (0 notifications)" })).toBeDefined()
  expect(screen.queryByText("First account row")).toBeNull()
  expect(screen.queryByText("Second account row")).toBeNull()
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.queryByRole("button", { name: /^Dismiss notification: / })).toBeNull()

  await act(async () => {
    finishSecondAccount(Response.json({
      success: true,
      notifications: [{ _id: "b-1", content: "Second account row only" }],
    }))
  })
  const list = await screen.findByRole("list", { name: "Notifications" })
  expect(within(list).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    "Second account row only",
  ])
  expect(screen.getByRole("button", { name: "Notifications (1 notification)" })).toBeDefined()
  await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(3))
})
