/// <reference types="vite/client" />

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { auth } from "@clerk/nextjs/server"
import { convexTest } from "convex-test"
import { fetchAction } from "convex/nextjs"
import { useQuery } from "convex/react"
import { getFunctionName } from "convex/server"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import PlaygroundPage from "../app/(main)/dashboard/playground/page"
import { POST } from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))
vi.mock("convex/react", () => ({ useQuery: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it("pauses sending and preview for blank recipients and displays the matching accepted notification", async () => {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "playground-fixture-owner" })
  await owner.mutation(api.owner.createOwner, {
    name: "Playground fixture",
    email: "playground@example.test",
    profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Playground fixture project" })
  const projects = await owner.query(api.project.getAllProjects, {})

  const developerUserId = "fixture-recipient"
  const content = "Notification for the same recipient"
  const previewArgs = { projectId, developerUserId }
  let preview = await owner.query(api.notification.getPlaygroundNotifications, previewArgs)
  let acceptedId: Id<"notifications"> | undefined

  vi.mocked(useQuery).mockImplementation((reference, args = {}) => {
    if (getFunctionName(reference) === getFunctionName(api.project.getAllProjects)) return projects
    if (args === "skip") return undefined
    return args?.projectId === projectId && args?.developerUserId === developerUserId ? preview : []
  })
  vi.mocked(auth).mockResolvedValue({
    userId: "playground-fixture-owner",
    getToken: async () => "fixture-clerk-token",
  } as Awaited<ReturnType<typeof auth>>)
  vi.mocked(fetchAction).mockImplementation((reference, args = {}, options?: { token?: string }) =>
    (options?.token === "fixture-clerk-token" ? owner : backend).action(reference, args),
  )
  vi.stubEnv("SOCKET_SERVER_URL", "https://relay.example.test")
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", "fixture-publisher-token")

  const send = vi.fn(async (init: RequestInit) => {
    const response = await POST(new NextRequest("https://dashboard.example.test/api/v1/send-notifications", {
      ...init, signal: init.signal ?? undefined,
    }))
    const result = await response.clone().json()
    acceptedId = result.notificationId
    preview = await owner.query(api.notification.getPlaygroundNotifications, previewArgs)
    return response
  })
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url === "/api/v1/send-notifications") return send(init)
    return Promise.resolve(new Response(null, { status: 204 }))
  })

  const user = userEvent.setup()
  render(<PlaygroundPage />)
  await user.click(screen.getByRole("button", { name: "Select a project" }))
  await user.click(screen.getByRole("button", { name: "Playground fixture project" }))
  await user.type(screen.getByPlaceholderText("Type your notification message..."), content)

  const recipient = screen.getByRole("textbox", { name: "Test user ID" })
  const sendButton = screen.getByRole("button", { name: "Send Test Notification" })
  await user.clear(recipient)
  expect(sendButton).toBeDisabled()
  expect(vi.mocked(useQuery).mock.lastCall?.[1]).toBe("skip")
  expect(screen.getByText("Enter a test user ID to preview notifications.")).toBeVisible()
  await user.click(sendButton)
  await user.type(recipient, "   ")
  expect(sendButton).toBeDisabled()
  expect(vi.mocked(useQuery).mock.lastCall?.[1]).toBe("skip")
  await user.click(sendButton)
  expect(send).not.toHaveBeenCalled()

  await user.type(recipient, developerUserId + " ")
  expect(sendButton).toBeEnabled()
  expect(vi.mocked(useQuery).mock.lastCall?.[1]).toEqual(previewArgs)
  await user.click(screen.getByText(`Notifications for ${developerUserId}`))
  await user.click(sendButton)

  expect(await screen.findByRole("listitem")).toHaveTextContent(content)
  expect(send).toHaveBeenCalledTimes(1)
  const request = send.mock.calls[0]?.[0]
  expect(typeof request?.body).toBe("string")
  expect(JSON.parse(String(request?.body))).toMatchObject({ projectId, userIds: [developerUserId], content })
  expect(acceptedId).toBeDefined()
  expect(preview).toEqual([{ _id: acceptedId, content }])
})
