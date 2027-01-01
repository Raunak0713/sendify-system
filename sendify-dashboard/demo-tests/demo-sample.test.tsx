// @vitest-environment jsdom
/// <reference types="vite/client" />

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { convexTest } from "convex-test"
import { useSyncExternalStore } from "react"
import { afterEach, expect, it, vi } from "vitest"
import Page from "../../sendify-test/app/page"
import { resetDemoInbox, sendDemoSample } from "../../sendify-test/app/send-demo-sample"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

const { auth, fetchMutation, useQuery, connectionState } = vi.hoisted(() => ({
  auth: vi.fn(),
  fetchMutation: vi.fn(),
  useQuery: vi.fn(),
  connectionState: vi.fn(() => ({ isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0 })),
}))
vi.mock("convex/nextjs", () => ({ fetchMutation }))
vi.mock("@clerk/nextjs/server", () => ({ auth }))
vi.mock("@clerk/clerk-react", () => ({ useAuth: () => ({ userId: "fixture-owner" }) }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useConvex: () => ({ connectionState }),
  useMutation: vi.fn(),
  useQuery,
}))

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it("sends from the mounted owner's sample button and sees one durable inbox row after remount", async () => {
  const deployment = "https://convex.fixture.test"
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", deployment)
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner" })
  await owner.mutation(api.owner.createOwner, {})
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Fixture inbox" })
  vi.stubEnv("DEMO_FEED_PROJECT_ID", projectId)
  vi.stubEnv("DEMO_FEED_SAMPLE_RECIPIENT_ID", "fixture-owner")
  auth.mockResolvedValue({ userId: "fixture-owner", getToken: async () => "fixture-owner-token" })

  const readInbox = () => owner.query(api.member.getNotifications, { projectId })
  const listeners = new Set<() => void>()
  let inbox = await readInbox()
  function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  useQuery.mockImplementation((reference, args) => {
    expect(reference).toEqual(api.member.getNotifications)
    expect(args).toEqual({ projectId, limit: 25 })
    return useSyncExternalStore(subscribe, () => inbox)
  })
  let loseNextResponse = true
  fetchMutation.mockImplementation(async (reference, input, options) => {
    expect(options).toEqual({ token: "fixture-owner-token", url: deployment })
    const result = await owner.mutation(reference, input)
    inbox = await readInbox()
    listeners.forEach(listener => listener())
    if (loseNextResponse) {
      loseNextResponse = false
      throw new Error("Synthetic lost response")
    }
    return result
  })
  const sampleResult = () => screen.getByRole("status", { name: "Sample result" }).textContent

  const page = render(await Page())
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
  expect(screen.getByText("No notifications yet")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
  fireEvent.click(screen.getByRole("button", { name: "Send a sample to my inbox" }))

  const content = "Your Sendify demo notification."
  // The first attempt commits but its response is lost. Its retry recovers the same notification.
  await waitFor(() => expect(sampleResult()).toContain("Could not confirm the sample"))
  fireEvent.click(screen.getByRole("button", { name: "Send a sample to my inbox" }))
  await waitFor(() => expect(sampleResult()).toContain("Sample accepted"))
  const [[, firstInput], [, retryInput]] = fetchMutation.mock.calls
  expect(firstInput).toEqual({
    projectId, userIds: ["fixture-owner"], content, idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
  })
  expect(retryInput).toEqual(firstInput)
  const { notificationId } = await fetchMutation.mock.results[1].value
  expect(sampleResult()).toContain(notificationId)
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
  expect(screen.getAllByText(content)).toHaveLength(1)

  page.unmount()
  inbox = await readInbox()
  expect(inbox.notifications).toMatchObject([{ _id: notificationId, content }])
  render(await Page())
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }))
  expect(screen.getAllByText(content)).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: "Notifications" }))

  fireEvent.click(screen.getByRole("button", { name: "Reset my inbox" }))
  await waitFor(() => expect(screen.getByRole("status", { name: "Reset result" }).textContent).toBe("Your demo inbox is empty."))
  expect((await readInbox()).notifications).toEqual([])

  // The scenario can start again with a new request.
  fireEvent.click(screen.getByRole("button", { name: "Send a sample to my inbox" }))
  await waitFor(() => expect(sampleResult()).toContain("Sample accepted"))
  expect(fetchMutation.mock.lastCall?.[1].idempotencyKey).not.toBe(firstInput.idempotencyKey)
  expect((await readInbox()).notifications).toHaveLength(1)
})

it("requires the configured recipient's session before requesting a send", async () => {
  vi.stubEnv("DEMO_FEED_PROJECT_ID", "fixture-project")
  vi.stubEnv("DEMO_FEED_SAMPLE_RECIPIENT_ID", "fixture-owner")
  const getToken = vi.fn()
  auth.mockResolvedValue({ userId: "other-recipient", getToken })
  const form = new FormData()
  form.set("idempotencyKey", "fixture-request")
  expect((await sendDemoSample({ message: "", completed: 0 }, form)).message).toContain("Sign in as the configured demo owner")
  expect((await resetDemoInbox({ message: "", completed: 0 })).message).toContain("Sign in as the configured demo owner")
  expect(getToken).not.toHaveBeenCalled()
  expect(fetchMutation).not.toHaveBeenCalled()
})
