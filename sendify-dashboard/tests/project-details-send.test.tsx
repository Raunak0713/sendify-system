/// <reference types="vite/client" />

import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { auth } from "@clerk/nextjs/server"
import { fetchAction } from "convex/nextjs"
import { useQuery } from "convex/react"
import { getFunctionName } from "convex/server"
import { convexTest } from "convex-test"
import { useParams } from "next/navigation"
import { NextRequest } from "next/server"
import { toast } from "sonner"
import { afterEach, expect, it, vi } from "vitest"
import ProjectPage from "../app/(main)/dashboard/projects/[projectId]/page"
import { POST as send } from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))
vi.mock("convex/react", () => ({ useQuery: vi.fn(), useMutation: vi.fn(), useAction: vi.fn() }))
vi.mock("next/navigation", () => ({ useParams: vi.fn(), useRouter: () => ({ push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const modules = import.meta.glob("../convex/**/*.ts")
const relayUrl = "https://relay.project-details.example.test"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it.each([
  { kind: "individual", open: "Send", submit: "Send Notification", recipientCount: 1 },
  { kind: "bulk", open: "Send to All", submit: "Send to All", recipientCount: 2 },
])("uses durable acceptance and reuses a lost $kind send from the project details page", async ({
  kind, open, submit, recipientCount,
}) => {
  const backend = convexTest(schema, modules)
  const subject = `project-details-${kind}-owner`
  const owner = backend.withIdentity({ subject })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Project details fixture", email: "project-details@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Project details fixture" })
  const recipients = ["details-first", "details-second"]
  await backend.run(async ({ db }) => {
    for (const developerUserId of recipients) await db.insert("members", { projectId, developerUserId })
  })

  const content = `Project details ${kind} notification`
  let project = await owner.query(api.project.getProjectById, { projectId })
  const member = project?.members[0]
  if (!project || !member || project.members.length !== 2) throw new Error("Project fixture needs two members")
  const expectedRecipients = recipientCount === 1 ? [member.developerUserId] : project.members.map((row) => row.developerUserId)
  let history = await owner.query(api.notification.getNotificationsByProject, { projectId })
  vi.mocked(useParams).mockReturnValue({ projectId })
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) => {
    if (getFunctionName(reference) === getFunctionName(api.project.getProjectById)) return project
    if (getFunctionName(reference) === getFunctionName(api.notification.getNotificationsByProject)) return history
    throw new Error("Unexpected project page query")
  })

  vi.mocked(auth).mockResolvedValue({
    userId: subject,
    getToken: async () => "fixture-clerk-token",
  } as Awaited<ReturnType<typeof auth>>)
  vi.mocked(fetchAction).mockImplementation((reference, args = {}, options?: { token?: string }) =>
    (options?.token === "fixture-clerk-token" ? owner : backend).action(reference, args),
  )
  vi.stubEnv("SOCKET_SERVER_URL", relayUrl)
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", "fixture-project-details-publisher")

  const acceptanceIds: string[] = []
  const requestKeys: Array<string | null> = []
  const publish = vi.fn(async (_init: RequestInit) => new Response(null, { status: 204 }))
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === `${relayUrl}/send-notification`) return publish(init)
    if (url !== "/api/v1/send-notifications") throw new Error(`Unexpected URL: ${url}`)

    const request = new NextRequest("https://dashboard.example.test/api/v1/send-notifications", {
      ...init, signal: init.signal ?? undefined,
    })
    requestKeys.push(request.headers.get("Idempotency-Key"))
    const response = await send(request)
    const accepted = await response.clone().json()
    expect(response.status).toBe(200)
    expect(accepted).toMatchObject({ success: true, delivery: "queued", projectId })
    acceptanceIds.push(accepted.notificationId)
    if (acceptanceIds.length === 1) throw new TypeError("Connection lost after acceptance")
    return response
  })

  const user = userEvent.setup()
  const { rerender } = render(<ProjectPage />)
  const controls = kind === "individual"
    ? within(screen.getByRole("row", { name: new RegExp(member.developerUserId) }))
    : screen
  await user.click(controls.getByRole("button", { name: open }))
  const popover = within(screen.getByRole("dialog"))
  fireEvent.change(popover.getByPlaceholderText("Type your message..."), { target: { value: content } })
  await user.click(popover.getByRole("button", { name: submit }))
  await vi.waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(popover.getByPlaceholderText("Type your message...")).toHaveValue(content)
  if (kind === "bulk") {
    project = { ...project, members: [...project.members].reverse() }
    rerender(<ProjectPage />)
  }
  await user.click(popover.getByRole("button", { name: submit }))
  await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith("Notification queued for delivery", expect.anything()))

  expect(requestKeys).toEqual([expect.any(String), requestKeys[0]])
  expect(acceptanceIds).toEqual([expect.any(String), acceptanceIds[0]])
  const [notificationId] = acceptanceIds
  await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1))
  await backend.finishInProgressScheduledFunctions()
  expect(JSON.parse(String(publish.mock.calls[0]![0].body))).toEqual({
    projectId, notificationId, userIds: [...expectedRecipients].sort(), content,
    outboxId: expect.any(String), attempt: 1,
  })

  for (const developerUserId of expectedRecipients) {
    await expect(owner.query(api.notification.getPlaygroundNotifications, { projectId, developerUserId }))
      .resolves.toEqual([{ _id: notificationId, content }])
  }
  history = await owner.query(api.notification.getNotificationsByProject, { projectId })
  expect(history).toEqual([expect.objectContaining({ _id: notificationId, content, recipientCount })])
  expect(await backend.run(({ db }) => db.get(ownerId))).toMatchObject({ notificationSent: recipientCount })

  if (kind === "bulk") await user.keyboard("{Escape}")
  await user.click(screen.getByRole("tab", { name: "History" }))
  expect(screen.getAllByText(content)).toHaveLength(1)
}, 15_000)
