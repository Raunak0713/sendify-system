// @vitest-environment jsdom
/// <reference types="vite/client" />

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { convexTest } from "convex-test"
import { useSyncExternalStore } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { POST as send } from "../../sendify-test/app/api/v1/send-notifications/route"
import { NotificationFeed } from "../../sendify-test/app/NotificationFeed"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

const { fetchMutation, useMutation, useQuery, connectionState } = vi.hoisted(() => ({
  fetchMutation: vi.fn(),
  useMutation: vi.fn(),
  useQuery: vi.fn(),
  connectionState: vi.fn(() => ({ isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 })),
}))
vi.mock("convex/nextjs", () => ({ fetchMutation }))
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: "fixture-owner", getToken: async () => "fixture-owner-token" }),
}))
vi.mock("@clerk/clerk-react", () => ({
  useAuth: () => ({ userId: "fixture-recipient" }),
}))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useConvex: () => ({ connectionState }),
  useMutation,
  useQuery,
}))

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it("renders the accepted notification in the mounted inbox and dismisses that same ID", async () => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://convex.fixture.test")
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner" })
  const recipient = backend.withIdentity({ subject: "fixture-recipient" })
  await owner.mutation(api.owner.createOwner, {})
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Fixture inbox" })
  const readInbox = () => recipient.query(api.member.getNotifications, { projectId })
  const listeners = new Set<() => void>()
  let inbox = await readInbox()
  function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  async function refreshInbox() {
    inbox = await readInbox()
    listeners.forEach(listener => listener())
  }
  useQuery.mockImplementation((reference, args) => {
    expect(reference).toEqual(api.member.getNotifications)
    expect(args).toEqual({ projectId, limit: 25 })
    return useSyncExternalStore(subscribe, () => inbox)
  })
  const dismiss = vi.fn(async (input) => {
    await recipient.mutation(api.member.dismissNotification, input)
    await refreshInbox()
  })
  useMutation.mockImplementation(reference => {
    expect(reference).toEqual(api.member.dismissNotification)
    return dismiss
  })
  fetchMutation.mockImplementation(async (reference, input, { token }) => {
    expect(token).toBe("fixture-owner-token")
    return owner.mutation(reference, input)
  })

  render(<NotificationFeed projectId={projectId} />)
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
  expect(screen.getByText("No notifications yet")).toBeTruthy()

  const content = "Synthetic demo notification"
  const response = await send(new Request("http://localhost/api/v1/send-notifications", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, userIds: ["fixture-recipient"], content }),
  }))
  expect(response.status).toBe(200)
  const { notificationId } = await response.json()
  await act(refreshInbox)
  expect(inbox.notifications).toMatchObject([{ _id: notificationId }])
  expect(screen.getAllByText(content)).toHaveLength(1)
  await act(refreshInbox)
  expect(inbox.notifications).toMatchObject([{ _id: notificationId }])
  expect(screen.getAllByText(content)).toHaveLength(1)

  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }))
  await waitFor(() => expect(screen.queryByText(content)).toBeNull())
  expect(dismiss).toHaveBeenCalledWith({ projectId, notificationId })
  expect((await readInbox()).notifications).toEqual([])
})

const row = (id: string, content: string, _creationTime = 1_700_000_000_000) =>
  ({ _id: id, _creationTime, projectId: "fixture-project", content })

it("keeps both rows and explains recovery when a dismissal is rejected, then removes one on retry", async () => {
  let history = { notifications: [row("first", "First notice"), row("second", "Second notice")], nextCursor: null }
  useQuery.mockImplementation(() => history)
  const dismiss = vi.fn().mockRejectedValueOnce(new Error("Synthetic outage"))
    .mockImplementation(async ({ notificationId }) => {
      history = { ...history, notifications: history.notifications.filter(({ _id }) => _id !== notificationId) }
    })
  useMutation.mockReturnValue(dismiss)

  render(<NotificationFeed projectId="fixture-project" />)
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
  const [dismissFirst] = screen.getAllByRole("button", { name: "Dismiss notification" })
  fireEvent.click(dismissFirst)
  expect((await screen.findByRole("alert")).textContent).toContain("still in your inbox")
  expect(screen.getByText("First notice")).toBeTruthy()
  expect(screen.getByText("Second notice")).toBeTruthy()

  fireEvent.click(dismissFirst)
  await waitFor(() => expect(screen.queryByText("First notice")).toBeNull())
  expect(screen.queryByRole("alert")).toBeNull()
  expect(screen.getByText("Second notice")).toBeTruthy()
})

it("keeps loaded rows visible while it loads older ones", () => {
  const newest = { notifications: [row("new", "New notice")], nextCursor: "1:older" }
  const longer = { notifications: [row("new", "New notice"), row("old", "Old notice", 1_600_000_000_000)], nextCursor: null }
  let ready = false
  useQuery.mockImplementation((_reference, { limit }) => limit === 25 ? newest : ready ? longer : undefined)
  const feed = render(<NotificationFeed projectId="fixture-project" />)
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
  fireEvent.click(screen.getByRole("button", { name: "Load older notifications" }))
  expect(screen.getByText("New notice")).toBeTruthy()
  expect(screen.getByRole("button", { name: "Loading older notifications…" })).toHaveProperty("disabled", true)

  ready = true
  feed.rerender(<NotificationFeed projectId="fixture-project" />)
  expect(screen.getByText("Old notice").closest("li")?.querySelector("time")?.dateTime).toBe("2020-09-13T12:26:40.000Z")
  expect(screen.queryByRole("button", { name: /older/ })).toBeNull()
})

it("labels the inbox as offline when its backend cannot be reached", () => {
  connectionState.mockReturnValue({ isWebSocketConnected: false, hasEverConnected: false, connectionRetries: 2 })
  useQuery.mockReturnValue(undefined)
  render(<NotificationFeed projectId="fixture-project" />)
  expect(screen.getByRole("status", { name: "Inbox connection" }).textContent).toContain("Offline")
})
