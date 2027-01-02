import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import { EmptyState } from "../components/EmptyState"
import { LoadingState } from "../components/LoadingState"
import type { NotificationPayload } from "../types"

vi.mock("../hooks/useNotificationSocket", () => ({
  useNotificationSocket: ({ onNewNotification, onReconnect }: {
    onNewNotification: (payload: NotificationPayload, expiresAt: number) => void
    onReconnect: () => void
  }) => {
    void onNewNotification
    void onReconnect
    return () => {}
  },
}))

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

function stubReducedMotion(reduced: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query === "(prefers-reduced-motion: reduce)",
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it("renders the empty state without a repeating glow or floating icon", async () => {
  stubReducedMotion(true)
  const { container } = render(<EmptyState theme="dark" />)
  const glow = container.querySelector<HTMLElement>('[style*="radial-gradient"]')
  await waitFor(() => expect(glow?.style.opacity).toBe("0.85"))
  expect(screen.getByText("No notifications yet")).toBeDefined()
})

it("renders the loading state without a spinning or pulsing indicator", async () => {
  stubReducedMotion(true)
  const { container } = render(<LoadingState theme="dark" />)
  const spinner = container.firstElementChild?.firstElementChild as HTMLElement | null
  await waitFor(() => expect(spinner?.style.opacity).toBe(""))
  expect(spinner?.style.transform ?? "").not.toContain("rotate")
  const skeleton = container.querySelector<HTMLElement>('[style*="height: 12px"]')
  expect(skeleton?.style.opacity).toBe("0.4")
  expect(screen.getByText("Loading notifications…")).toBeDefined()
})

it("opens, receives, and dismisses rows immediately with reduced motion enabled", async () => {
  stubReducedMotion(true)
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(Response.json({
      success: true,
      notifications: [{ _id: "row", content: "Row content" }],
    }))
    .mockResolvedValueOnce(Response.json({ success: true }))
  vi.stubGlobal("fetch", fetchHistory)

  render(<NotificationFeed userId="motion-fixture" getRecipientSession={session} />)
  fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
  expect(await screen.findByText("Row content")).toBeDefined()

  const dialog = screen.getByRole("dialog", { name: "Notifications" })
  const row = within(dialog).getByText("Row content").closest("li")
  await waitFor(() => expect(row?.style.opacity).toBe("1"))
  expect(row?.style.transform ?? "").not.toContain("translateY")

  fireEvent.click(screen.getByRole("button", { name: /^Dismiss notification: / }))
  await waitFor(() => expect(screen.queryByText("Row content")).toBeNull())
  expect(await screen.findByText("No notifications yet")).toBeDefined()
})
