import { readFileSync } from "node:fs"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
import { defaultMessages, resolveMessages, type NotificationFeedMessages } from "../messages"

const session = async () => ({ recipientSession: "A".repeat(43), expiresAt: Date.now() + 60_000 })

const plurals = new Intl.PluralRules("ar")
const arabic: Partial<NotificationFeedMessages> = {
  title: "الإشعارات",
  bell: (count) => `الإشعارات (${count}، ${plurals.select(count)})`,
  badge: (count) => new Intl.NumberFormat("ar-EG").format(count),
  errorTitle: "تعذر تحميل الإشعارات",
  historyFailed: "حاول مرة أخرى",
  retry: "إعادة",
  retryLabel: "إعادة التحميل",
  dismiss: ({ content }) => `إخفاء: ${content}`,
  openAction: ({ label, content }) => `${label}: ${content} (علامة تبويب جديدة)`,
  dismissalFailed: "تعذر الإخفاء",
  footer: "بدعم من {brand} اليوم",
}

afterEach(() => vi.unstubAllGlobals())

it("uses host text for the heading, errors, count, and actions", async () => {
  const fetchFeed = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({
      success: true,
      notifications: [1, 2, 3].map((id) => ({
        _id: `row-${id}`, content: `الطلب ${id}`, buttonText: "عرض", buttonUrl: "https://example.test/",
      })),
    }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  vi.stubGlobal("fetch", fetchFeed)
  render(
    <div dir="rtl">
      <NotificationFeed userId="arabic" getRecipientSession={session} baseUrl="" realtime={false} messages={arabic} />
    </div>,
  )
  const bell = screen.getByRole("button", { name: "الإشعارات (0، zero)" })
  fireEvent.click(bell)
  expect(await screen.findByText("تعذر تحميل الإشعارات")).toBeDefined()
  expect(screen.getAllByText("حاول مرة أخرى").length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole("button", { name: "إعادة التحميل" }))

  const panel = screen.getByRole("dialog", { name: "الإشعارات" })
  expect(await within(panel).findByRole("link", { name: "عرض: الطلب 2 (علامة تبويب جديدة)" })).toBeDefined()
  expect(within(panel).getByRole("heading", { name: "الإشعارات" })).toBeDefined()
  expect(bell.getAttribute("aria-label")).toBe("الإشعارات (3، few)")
  expect(bell.textContent).toBe("٣")
  expect(panel.textContent).toContain("بدعم من Sendify اليوم")

  fireEvent.click(within(panel).getByRole("button", { name: "إخفاء: الطلب 1" }))
  await waitFor(() => expect(within(panel).getByRole("alert").textContent).toBe("تعذر الإخفاء"))
})

it("keeps the English default for messages the host leaves out", () => {
  expect(resolveMessages()).toBe(defaultMessages)
  const resolved = resolveMessages({ title: "Inbox", close: undefined })
  expect(resolved.title).toBe("Inbox")
  expect(resolved.close).toBe("Close notifications")
  expect(defaultMessages.bell(1)).toBe("Notifications (1 notification)")
  expect(defaultMessages.bell(1200)).toBe("Notifications (1,200 notifications)")
})

it("documents every message", () => {
  const readme = readFileSync("README.md", "utf8")
  const missing = Object.keys(defaultMessages).filter((key) => !new RegExp(`\`${key}[\`(]`).test(readme))
  expect(missing).toEqual([])
})
