import { render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NotificationFeed } from "../NotificationFeed"

const relay = vi.hoisted(() => ({ connects: 0 }))

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => {
    relay.connects += 1
    return {
      connect: vi.fn(),
      on: vi.fn(),
      removeAllListeners: vi.fn(),
      disconnect: vi.fn(),
      active: false,
    }
  }),
}))

const session = async () => ({
  recipientSession: "A".repeat(43),
  expiresAt: Date.now() + 60_000,
})

function history() {
  return Response.json({ success: true, notifications: [{ _id: "row", content: "Row content" }] })
}

afterEach(() => {
  relay.connects = 0
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  { baseUrl: "https://self-hosted.example.test", socketUrl: undefined },
  { baseUrl: undefined, socketUrl: "https://relay.example.test" },
])("reports a local fault for a partial self-hosted configuration (%o)", (props) => {
  const fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)

  expect(() => render(
    <NotificationFeed userId="endpoint-fixture" getRecipientSession={session} {...props} />,
  )).toThrow("Sendify: self-hosting needs both baseUrl and socketUrl. Pass realtime={false} for a history-only feed")
  expect(fetchMock).not.toHaveBeenCalled()
  expect(relay.connects).toBe(0)
})

it("uses the history-only mode against the configured REST endpoint without a relay", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(history())
  vi.stubGlobal("fetch", fetchMock)

  render(
    <NotificationFeed
      userId="endpoint-fixture"
      getRecipientSession={session}
      baseUrl="https://self-hosted.example.test/"
      realtime={false}
    />,
  )
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  expect(fetchMock.mock.calls[0][0]).toBe("https://self-hosted.example.test/api/v1/get-notifications")
  expect(relay.connects).toBe(0)
})

it("uses the hosted REST endpoint without a relay in history-only mode", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(history())
  vi.stubGlobal("fetch", fetchMock)

  render(<NotificationFeed userId="endpoint-fixture" getRecipientSession={session} realtime={false} />)
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  expect(fetchMock.mock.calls[0][0]).toBe("https://sendify.100xbuild.com/api/v1/get-notifications")
  expect(relay.connects).toBe(0)
})

it("keeps a complete self-hosted pair on both destinations", async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(history())
  vi.stubGlobal("fetch", fetchMock)

  render(
    <NotificationFeed
      userId="endpoint-fixture"
      getRecipientSession={session}
      baseUrl="https://self-hosted.example.test"
      socketUrl="https://relay.example.test"
    />,
  )
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  expect(fetchMock.mock.calls[0][0]).toBe("https://self-hosted.example.test/api/v1/get-notifications")
  expect(relay.connects).toBe(1)
  expect(screen.queryByRole("alert")).toBeNull()
})
