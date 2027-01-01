import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react"
import { fetchAction } from "convex/nextjs"
import { expect, it, vi } from "vitest"
import { NotificationFeed } from "../../sendify/src/NotificationFeed"
import { POST as readHistory } from "../app/api/v1/get-notifications/route"
import { api } from "../convex/_generated/api"
import { startRelay } from "./relay-fixture"

vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))

async function withRelayFeeds(
  test: (fixture: ReturnType<typeof connectFeedFixture>) => Promise<void>,
) {
  const relay = await startRelay()
  try {
    await test(connectFeedFixture(relay))
  } finally {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    await relay.close()
  }
}

function connectFeedFixture(fixture: Awaited<ReturnType<typeof startRelay>>) {
  const { backend, relayUrl } = fixture
  const realFetch = globalThis.fetch
  vi.mocked(fetchAction).mockImplementation((...parameters) => {
    const [ref, args = {}] = parameters
    return backend.action(ref, args)
  })
  vi.stubGlobal("fetch", (input: string | URL | Request, options?: RequestInit) => {
    if (typeof input === "string" && input.startsWith(`${relayUrl}/api/v1/get-notifications`)) {
      return readHistory(new Request(input, { method: options?.method, headers: options?.headers }))
    }
    return realFetch(input, options)
  })

  const userId = "consistency-recipient"
  const prepare = async () => {
    const { projectId } = await fixture.project("Feed consistency")
    const memberId = await backend.run(({ db }) => db.insert("members", { projectId, developerUserId: userId }))

    async function device(fixtureByte: number) {
      const { token } = await fixture.session(projectId, userId, fixtureByte)
      const recipientSession = await backend.action(api.notification.resolveRelayRecipientSession, {
        recipientSessionToken: token,
      })
      if (!recipientSession) throw new Error("The fixture recipient session did not resolve")
      const session = { recipientSession: token, expiresAt: recipientSession.expiresAt }
      return {
        token,
        async mount() {
          const feed = render(<NotificationFeed
            userId={userId}
            projectId={projectId}
            getRecipientSession={async () => session}
            baseUrl={relayUrl}
            socketUrl={relayUrl}
          />)
          const ui = within(feed.container)
          fireEvent.click(ui.getByRole("button", { name: /^Notifications/ }))
          expect(await ui.findByText("Live updates on", {}, { timeout: 5_000 })).toBeInTheDocument()
          return { ...feed, ui }
        },
      }
    }

    async function queue(content: string, userIds = [userId]) {
      return backend.run(async ({ db }) => {
        const notificationId = await db.insert("notifications", { projectId, content })
        await db.insert("notificationMembers", { projectId, memberId, notificationId })
        return db.insert("notificationOutbox", {
          projectId, notificationId, userIds, attempts: 0, nextAttemptAt: Date.now(),
        })
      })
    }

    return { device, queue, userId }
  }

  return { ...fixture, prepare }
}

it("preserves one row and badge increment on both devices after a repeated offer", async () => {
  await withRelayFeeds(async ({ relay, prepare, claim, publish }) => {
    const realNow = Date.now.bind(Date)
    let clockOffset = 0
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + clockOffset)

    const { device, queue, userId } = await prepare()
    const first = await (await device(43)).mount()
    const second = await (await device(44)).mount()
    const devices = [first, second]

    const offers = [...relay.io.sockets.sockets.values()].map((socket) => {
      const observer = vi.fn()
      socket.onAnyOutgoing(observer)
      return observer
    })
    expect(offers).toHaveLength(2)

    const repeated = "One logical notification"
    const outboxId = await queue(repeated, [userId, userId])
    const initial = await claim(outboxId)
    expect(initial.userIds).toEqual([userId])
    const firstResponse = await act(() => publish({ ...initial, userIds: [userId, userId] }))
    expect(firstResponse.status).toBe(200)
    expect(await firstResponse.json()).toMatchObject({
      notificationId: initial.notificationId,
      routing: { offeredRecipientCount: 1, offlineRecipientCount: 0 },
    })
    for (const { ui } of devices) {
      expect(await ui.findByText(repeated)).toBeInTheDocument()
      expect(ui.getByRole("button", { name: "Notifications (1 notification)" })).toBeInTheDocument()
    }
    for (const observer of offers) expect(observer).toHaveBeenCalledTimes(1)

    // Simulate a lost response whose retry outlives the relay's replay cache.
    clockOffset = 11 * 60_000
    const retry = await claim(outboxId)
    expect(retry).toMatchObject({ attempt: 2, notificationId: initial.notificationId })
    const replay = await act(() => publish(retry))
    expect(replay.status).toBe(200)
    await replay.json()
    for (const observer of offers) {
      expect(observer.mock.calls.map(([event, payload]) => [event, payload.notificationId]))
        .toEqual([
          ["new-notification", initial.notificationId],
          ["new-notification", initial.notificationId],
        ])
    }

    // Socket.IO's ordered delivery makes the next offer a processing barrier.
    const marker = "Another logical notification"
    const markerPublication = await claim(await queue(marker))
    const next = await act(() => publish(markerPublication))
    expect(next.status).toBe(200)
    await next.json()
    await waitFor(() => {
      for (const { ui } of devices) {
        expect(ui.getByText(marker)).toBeInTheDocument()
        expect(ui.getAllByText(repeated)).toHaveLength(1)
        expect(ui.getByRole("button", { name: "Notifications (2 notifications)" })).toBeInTheDocument()
      }
    })
  })
}, 15_000)

it("places a late offer in durable order and preserves its creation time across devices and reload", async () => {
  await withRelayFeeds(async ({ relay, relayUrl, prepare, claim, publish }) => {
    const { device, queue } = await prepare()
    const firstDevice = await device(45)
    const secondDevice = await device(46)
    const first = await firstDevice.mount()
    const second = await secondDevice.mount()

    const older = await claim(await queue("Older durable row"))
    const newer = await claim(await queue("Newer durable row"))
    expect(newer.timestamp).toBeGreaterThan(older.timestamp)
    const offers = [...relay.io.sockets.sockets.values()].map((socket) => {
      const observer = vi.fn()
      socket.onAnyOutgoing(observer)
      return observer
    })
    expect(offers).toHaveLength(2)

    for (const publication of [newer, older]) {
      const response = await act(() => publish(publication))
      expect(response.status).toBe(200)
      await response.json()
    }

    const expectedOrder = [newer.notificationId, older.notificationId]
    function checkOrder(feed: typeof first) {
      expect([...feed.container.querySelectorAll("[data-sendify-row]")]
        .map((row) => row.getAttribute("data-sendify-row"))).toEqual(expectedOrder)
    }

    await waitFor(() => {
      checkOrder(first)
      checkOrder(second)
    })
    for (const observer of offers) {
      expect(observer.mock.calls).toEqual([newer, older].map(({ notificationId, timestamp }) => [
        "new-notification", expect.objectContaining({ notificationId, timestamp }),
      ]))
    }

    first.unmount()
    const reloaded = await firstDevice.mount()
    checkOrder(reloaded)
    for (const device of [firstDevice, secondDevice]) {
      const response = await readHistory(new Request(`${relayUrl}/api/v1/get-notifications`, {
        method: "POST",
        headers: { Authorization: `Bearer ${device.token}` },
      }))
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        success: true,
        notifications: [newer, older].map(({ notificationId, timestamp }) => ({
          _id: notificationId, _creationTime: timestamp,
        })),
      })
    }
  })
}, 15_000)
