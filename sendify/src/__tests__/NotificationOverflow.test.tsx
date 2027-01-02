import { render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationItem } from "../components/NotificationItem"

const props = { theme: "dark" as const, onDelete: vi.fn() }

it("wraps long unbroken content without letting the row control shrink", () => {
  const content = `ID-${"A".repeat(180)}`
  render(
    <NotificationItem
      {...props}
      notification={{
        notificationId: "long",
        content,
        buttonText: "إجراء إضافي طويل",
        buttonUrl: "https://example.test/details",
      }}
    />,
  )

  const message = screen.getByText(content)
  expect(message.style.minWidth).toBe("0")
  expect(message.style.overflowWrap).toBe("anywhere")
  expect(message.style.wordBreak).toBe("break-word")

  const dismiss = screen.getByRole("button", { name: /^Dismiss notification: / })
  expect(dismiss.style.flexShrink).toBe("0")
  expect(dismiss.style.minWidth).toBe("30px")
  expect(dismiss.style.minHeight).toBe("30px")
})

it("keeps a localized action label inside the row width", () => {
  render(
    <NotificationItem
      {...props}
      notification={{
        notificationId: "rtl",
        content: "رسالة إشعار طويلة",
        buttonText: "عرض التفاصيل الكاملة",
        buttonUrl: "https://example.test/details",
      }}
    />,
  )

  const action = screen.getByRole("link", { name: /^عرض التفاصيل الكاملة: / })
  expect(action.style.maxWidth).toBe("100%")
  expect(action.style.overflowWrap).toBe("anywhere")
  expect(action.style.whiteSpace).toBe("normal")
})
