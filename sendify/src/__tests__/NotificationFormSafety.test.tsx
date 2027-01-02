import type { FormEvent } from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"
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

it("never submits a host form from the retry or dismissal controls", async () => {
  const submit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault())
  const fetchHistory = vi.fn()
    .mockResolvedValueOnce(Response.json({
      success: true,
      notifications: [{ _id: "row", content: "Row content" }],
    }))
    .mockResolvedValueOnce(Response.json({ success: true }))
  vi.stubGlobal("fetch", fetchHistory)

  try {
    render(
      <form onSubmit={submit}>
        <NotificationFeed userId="form-fixture" getRecipientSession={session} />
        <button type="submit">Host submit</button>
      </form>,
    )
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    expect(await screen.findByText("Row content")).toBeDefined()

    const dismiss = screen.getByRole("button", { name: /^Dismiss notification: / })
    expect(dismiss.getAttribute("type")).toBe("button")
    fireEvent.click(dismiss)
    await waitFor(() => expect(screen.queryByText("Row content")).toBeNull())
    expect(submit).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Host submit" }))
    expect(submit).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
  }
})

it("marks the error retry control as a non-submit button", async () => {
  const submit = vi.fn((event: FormEvent<HTMLFormElement>) => event.preventDefault())
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network error")))

  try {
    render(
      <form onSubmit={submit}>
        <NotificationFeed userId="form-fixture" getRecipientSession={session} />
      </form>,
    )
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const retry = await screen.findByRole("button", { name: "Retry loading notifications" })
    expect(retry.getAttribute("type")).toBe("button")
    fireEvent.click(retry)
    await waitFor(() => expect(submit).not.toHaveBeenCalled())
  } finally {
    vi.unstubAllGlobals()
  }
})
