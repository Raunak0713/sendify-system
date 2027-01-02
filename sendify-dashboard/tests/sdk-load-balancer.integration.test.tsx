import { randomUUID } from "node:crypto"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../../sendify/src/NotificationFeed"
import { createRedisPeers } from "../../sendify-socket/src/peers"
import { createRelay } from "../../sendify-socket/src/relay"
import { startLoadBalancer } from "../../sendify-socket/tests/fixtures/load-balancer.cjs"
import { startRedis } from "../../sendify-socket/tests/fixtures/redis.cjs"

it("keeps the feed live behind a load balancer without affinity when a relay is removed", async () => {
  const projectId = "balanced-project"
  const publisherToken = "fixture-publisher"
  const expiresAt = Date.now() + 60_000
  const redis = await startRedis()
  const namespace = `sendify-relay-test:${randomUUID()}`
  const fetchNetwork = globalThis.fetch

  async function startRelay() {
    const relay = createRelay({
      publisherToken,
      frontendOrigin: window.location.origin,
      resolveRecipient: async () => ({ projectId, developerUserId: "reader", expiresAt }),
      authorizePublication: async () => true,
      peers: createRedisPeers({ url: redis.url, namespace }),
    })
    await relay.joinPeers()
    relay.server.listen(0, "127.0.0.1")
    await once(relay.server, "listening", { signal: AbortSignal.timeout(3_000) })
    return { relay, origin: `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}` }
  }
  const relays = [await startRelay(), await startRelay()] as const
  const [removed, remaining] = relays
  const balancer = await startLoadBalancer(relays.map(({ origin }) => origin))
  let feed: ReturnType<typeof render> | undefined

  async function publish(origin: string, id: string) {
    const response = await fetchNetwork(`${origin}/send-notification`, {
      method: "POST",
      headers: { Authorization: `Bearer ${publisherToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ outboxId: id, attempt: 1, projectId, notificationId: id, userIds: ["reader"], content: id }),
    })
    expect((await response.json()).routing).toEqual({ offeredRecipientCount: 1, offlineRecipientCount: 0 })
  }

  try {
    vi.stubGlobal("fetch", async () => Response.json({ success: true, notifications: [], nextCursor: null }))
    feed = render(<NotificationFeed
      userId="reader"
      projectId={projectId}
      getRecipientSession={async () => ({ recipientSession: "A".repeat(43), expiresAt })}
      baseUrl={balancer.origin}
      socketUrl={balancer.origin}
    />)
    fireEvent.click(screen.getByRole("button", { name: /^notifications/i }))
    expect(await screen.findByText("Live updates on")).toBeInTheDocument()
    expect(balancer.requests).toEqual([{ transport: "websocket", origin: removed.origin }])

    await act(() => publish(remaining.origin, "Sent to the other relay"))
    expect(await screen.findByText("Sent to the other relay")).toBeInTheDocument()

    balancer.route(remaining.origin)
    await act(() => removed.relay.drain())
    await vi.waitFor(() => expect(remaining.relay.io.sockets.sockets.size).toBe(1), { timeout: 5_000 })
    expect(await screen.findByText("Live updates on", {}, { timeout: 3_000 })).toBeInTheDocument()
    await act(() => publish(remaining.origin, "Sent after the change"))
    expect(await screen.findByText("Sent after the change")).toBeInTheDocument()
  } finally {
    feed?.unmount()
    for (const { relay } of relays) await relay.close()
    await balancer.close()
    await redis.close()
    vi.unstubAllGlobals()
  }
}, 20_000)
