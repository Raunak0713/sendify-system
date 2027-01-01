import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../../sendify/src/NotificationFeed"
import { createRelay } from "../../sendify-socket/src/relay"

it("distinguishes relay unavailability from session expiry and returns to live after sign-in", async () => {
  const firstToken = "A".repeat(43)
  const replacementToken = "B".repeat(43)
  const projectId = "session-recovery-project"
  const userId = "session-recovery-recipient"
  const hostExpiry = Date.now() + 60_000
  let dependencyAvailable = false
  let signedInSession: { recipientSession: string; expiresAt: number } | null = {
    recipientSession: firstToken, expiresAt: hostExpiry,
  }
  const getRecipientSession = vi.fn(async () => signedInSession)
  const resolveRecipient = vi.fn(async (token: string) => {
    if (!dependencyAvailable) throw new Error("Fixture authorization service unavailable")
    if (token === firstToken) {
      return { projectId, developerUserId: userId, expiresAt: Date.now() + 3_000 }
    }
    if (token === replacementToken) return { projectId, developerUserId: userId, expiresAt: hostExpiry }
    return null
  })
  const relay = createRelay({
    publisherToken: "fixture-publisher",
    frontendOrigin: window.location.origin,
    resolveRecipient,
    authorizePublication: async () => true,
  })
  const deadline = AbortSignal.timeout(9_000)
  let feed: ReturnType<typeof render> | undefined

  try {
    relay.server.listen(0, "127.0.0.1")
    await once(relay.server, "listening", { signal: deadline })
    const url = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`
    vi.stubGlobal("fetch", async () => Response.json({ success: true, notifications: [] }))
    feed = render(<NotificationFeed
      userId={userId}
      projectId={projectId}
      getRecipientSession={getRecipientSession}
      baseUrl={url}
      socketUrl={url}
    />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    const status = screen.getByRole("status", { name: "Live notification connection" })
    await waitFor(() => expect(status).toHaveTextContent("Live updates temporarily offline"))
    expect(resolveRecipient.mock.calls).toEqual([[firstToken]])
    expect(screen.queryByText(/sign in to reconnect/i)).not.toBeInTheDocument()
    expect(screen.queryByText("Live updates on")).not.toBeInTheDocument()

    dependencyAvailable = true
    const connected = once(relay.io, "connection", { signal: deadline })
    fireEvent.click(screen.getByRole("button", { name: "Reconnect live updates", hidden: true }))
    const [first] = await act(() => connected)
    const offers = vi.fn()
    first.onAnyOutgoing(offers)
    expect(await screen.findByText("Live updates on")).toBeInTheDocument()
    expect(status).toBeEmptyDOMElement()

    signedInSession = null
    const disconnected = once(first, "disconnect", { signal: deadline })
    await act(() => disconnected)
    expect(offers.mock.calls).toContainEqual(["recipient-session-expired"])
    await waitFor(() => expect(status).toHaveTextContent("Sign in to reconnect"))
    expect(screen.queryByText("Live updates temporarily offline")).not.toBeInTheDocument()
    expect(screen.queryByText("Live updates on")).not.toBeInTheDocument()

    signedInSession = { recipientSession: replacementToken, expiresAt: hostExpiry }
    const replacementConnection = once(relay.io, "connection", { signal: deadline })
    fireEvent.click(screen.getByRole("button", { name: "Reconnect live updates", hidden: true }))
    const [replacement] = await act(() => replacementConnection)
    expect(replacement.handshake.auth.recipientSession).toBe(replacementToken)
    expect(await screen.findByText("Live updates on")).toBeInTheDocument()
    expect(status).toBeEmptyDOMElement()
    expect(screen.queryAllByRole("alert")).toHaveLength(0)
  } finally {
    feed?.unmount()
    vi.unstubAllGlobals()
    await relay.io.close()
  }
}, 11_000)
