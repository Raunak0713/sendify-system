import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import { parseHistoryPage } from "../payloads"

const socketHandlers = vi.hoisted(() => ({}) as Record<string, (...args: unknown[]) => void>)

vi.mock("socket.io-client", () => ({
  io: vi.fn((_url: string, options: { auth: (callback: (data: unknown) => void) => void }) => ({
    connect: vi.fn(() => options.auth(() => {})),
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => { socketHandlers[event] = cb }),
    disconnect: vi.fn(),
    active: false,
  })),
}))

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

afterEach(() => {
  Object.keys(socketHandlers).forEach((key) => delete socketHandlers[key])
  vi.unstubAllGlobals()
})

it("decodes history timestamps and keeps undated rows without substituting the current time", () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-01-02T03:04:05.000Z"))
  try {
    const history = parseHistoryPage({
      success: true,
      notifications: [
        { _id: "current", projectId: "fixture-project", content: "Current wire format", _creationTime: 1_700_000_000_000 },
        { _id: "invalid", projectId: "fixture-project", _creationTime: 1_700_000_000_000 },
        { _id: "iso", content: "Legacy ISO date", _creationTime: "2023-11-14T15:13:21-07:00" },
        { _id: "missing-date", content: "Missing date" },
        { _id: "invalid-date", content: "Invalid date", _creationTime: "not-a-date" },
      ],
      nextCursor: "next-history-page",
    })

    expect(history).toStrictEqual({
      records: [
        { notificationId: "current", content: "Current wire format", timestamp: "2023-11-14T22:13:20.000Z" },
        { notificationId: "iso", content: "Legacy ISO date", timestamp: "2023-11-14T22:13:21.000Z" },
        { notificationId: "missing-date", content: "Missing date" },
        { notificationId: "invalid-date", content: "Invalid date" },
      ],
      cursor: "next-history-page",
      dropped: 1,
    })
  } finally {
    vi.useRealTimers()
  }
})

it("keeps valid history records and drops malformed records while retaining undated rows", async () => {
  const fetchHistory = vi.fn().mockResolvedValueOnce(Response.json({
    success: true,
    notifications: [
      { _id: "valid", content: "Valid row", buttonText: "View", buttonUrl: "https://example.test/item", _creationTime: 1_700_000_000_000 },
      { _id: "bad-timestamp", content: "Kept without timestamp", _creationTime: 1e30 },
      { _id: "bad-timestamp-type", content: "Kept with invalid date string", _creationTime: "not-a-date" },
      { _id: "empty-content", content: "" },
      { _id: "oversized-content", content: "x".repeat(281) },
      { _id: "field-shape-v2", content: { body: "unsupported revision" } },
      { _id: 42, content: "Numeric id" },
      null,
      "string row",
      { content: "Missing id" },
    ],
  }))
  vi.stubGlobal("fetch", fetchHistory)

  render(<NotificationFeed userId="payload-fixture" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  const list = await screen.findByRole("list", { name: "Notifications" })
  expect(within(list).getAllByRole("listitem").map((row) => row.querySelector("p")?.textContent)).toEqual([
    "Valid row",
    "Kept without timestamp",
    "Kept with invalid date string",
  ])
})

it("treats an unsupported history envelope as invalid history", async () => {
  const fetchHistory = vi.fn().mockResolvedValueOnce(Response.json({
    success: "true",
    notifications: [{ _id: "row", content: "Row content" }],
  }))
  vi.stubGlobal("fetch", fetchHistory)

  render(<NotificationFeed userId="payload-fixture" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  expect(await screen.findByText("Failed to load notifications")).toBeDefined()
  expect(screen.queryByText("Row content")).toBeNull()
})

it("bounds an oversized history page before rendering rows", () => {
  const notifications = Array.from({ length: 230 }, (_value, index) => ({
    _id: `row-${index}`,
    content: `Row ${index}`,
  }))

  const page = parseHistoryPage({ success: true, notifications })

  expect(page?.records.map(({ notificationId }) => notificationId)).toEqual(
    notifications.slice(0, 200).map(({ _id }) => _id),
  )
  expect(page?.dropped).toBe(30)
})

it("drops malformed relay payloads and keeps valid live arrivals", async () => {
  const fetchHistory = vi.fn().mockResolvedValueOnce(Response.json({ success: true, notifications: [] }))
  vi.stubGlobal("fetch", fetchHistory)

  render(<NotificationFeed userId="payload-fixture" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  expect(await screen.findByText("No notifications yet")).toBeDefined()
  await act(async () => { await Promise.resolve() })

  await act(async () => { socketHandlers["new-notification"]?.({ notificationId: "live", content: "Live row", timestamp: "bad" }) })
  expect(await screen.findByText("Live row")).toBeDefined()

  await act(async () => {
    socketHandlers["new-notification"]?.({ notificationId: "oversized", content: "x".repeat(281) })
    socketHandlers["new-notification"]?.({ notificationId: "no-content" })
    socketHandlers["new-notification"]?.("not-an-object")
    socketHandlers["new-notification"]?.({ notificationId: "x".repeat(129), content: "Too long id" })
  })
  const list = screen.getByRole("list", { name: "Notifications" })
  expect(within(list).getAllByRole("listitem").map((row) => row.querySelector("p")?.textContent)).toEqual(["Live row"])
})
