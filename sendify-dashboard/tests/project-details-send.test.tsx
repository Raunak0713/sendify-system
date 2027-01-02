/// <reference types="vite/client" />

import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { webcrypto } from "node:crypto"
import { NotificationFeed } from "../../sendify/src/client"
import { auth, currentUser } from "@clerk/nextjs/server"
import { fetchAction, fetchMutation, fetchQuery } from "convex/nextjs"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { getFunctionName } from "convex/server"
import { convexTest } from "convex-test"
import { redirect, ReadonlyURLSearchParams, useParams, useSearchParams } from "next/navigation"
import { NextRequest } from "next/server"
import { toast } from "sonner"
import { afterEach, expect, it, vi } from "vitest"
import ProjectPage from "../app/(main)/dashboard/projects/[projectId]/page"
import RecipientsPage from "../app/(main)/dashboard/projects/[projectId]/recipients/page"
import ProjectsPage from "../app/(main)/dashboard/projects/page"
import OnboardingPage from "../app/(main)/onboarding/page"
import { POST as recipientHistory } from "../app/api/v1/get-notifications/route"
import { POST as issueSession } from "../app/api/v1/recipient-session/route"
import { POST as send } from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import schema from "../convex/schema"

const { push, replace } = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn(), currentUser: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn(), fetchMutation: vi.fn(), fetchQuery: vi.fn() }))
vi.mock("convex/react", () => ({ useQuery: vi.fn(), usePaginatedQuery: vi.fn(), useMutation: vi.fn(), useAction: vi.fn() }))
vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  redirect: vi.fn(),
  useParams: vi.fn(),
  useRouter: () => ({ push, replace }),
  useSearchParams: vi.fn(() => new URLSearchParams()),
}))
vi.mock("../../sendify/src/hooks/useNotificationSocket", () => ({ useNotificationSocket: () => () => {} }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

/** The project's totals and account balance, which these tests leave loading. */
function isFigureQuery(reference: Parameters<typeof getFunctionName>[0]) {
  return [api.project.getProjectStats, api.owner.checkExisting].some((query) => getFunctionName(query) === getFunctionName(reference))
}

const modules = import.meta.glob("../convex/**/*.ts")
const relayUrl = "https://relay.project-details.example.test"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it("onboards an owner, opens project setup, and receives a retried test in a separate SDK feed", async () => {
  const backend = convexTest(schema, modules)
  const subject = "project-setup-fixture-owner"
  const owner = backend.withIdentity({ subject })
  vi.stubGlobal("crypto", webcrypto)
  vi.mocked(auth).mockResolvedValue({
    userId: subject, getToken: async () => "fixture-clerk-token",
  } as Awaited<ReturnType<typeof auth>>)
  vi.mocked(currentUser).mockResolvedValue({
    id: subject, firstName: "Setup fixture", emailAddresses: [{ emailAddress: "setup@example.test" }], imageUrl: "",
  } as Awaited<ReturnType<typeof currentUser>>)
  vi.mocked(fetchQuery).mockImplementation((ref, args = {}, options?: { token?: string }) =>
    (options?.token === "fixture-clerk-token" ? owner : backend).query(ref, args),
  )
  vi.mocked(fetchMutation).mockImplementation((ref, args = {}, options?: { token?: string }) =>
    (options?.token === "fixture-clerk-token" ? owner : backend).mutation(ref, args),
  )
  vi.mocked(redirect).mockImplementation((path) => { throw new Error(path) })
  expect(await backend.run(({ db }) => db.query("owners").collect())).toHaveLength(0)
  await expect(OnboardingPage()).rejects.toThrow("/dashboard/projects")
  const [createdOwner] = await backend.run(({ db }) => db.query("owners").collect())
  const ownerId = createdOwner!._id
  const projects = await owner.query(api.project.getAllProjects, {})
  expect(projects).toEqual([])

  vi.mocked(useMutation).mockImplementation((reference) =>
    ((args) => owner.mutation(reference, args)) as ReturnType<typeof useMutation>,
  )
  vi.mocked(useQuery).mockReturnValue(projects)
  const user = userEvent.setup()
  const list = render(<ProjectsPage />)
  await user.click(screen.getByRole("button", { name: "Create your first project" }))
  await user.type(screen.getByPlaceholderText("My awesome app"), "Setup fixture project")
  await user.click(screen.getByRole("button", { name: "Create project" }))
  await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1))
  const [created] = await owner.query(api.project.getAllProjects, {})
  const projectId = created!._id
  expect(push).toHaveBeenCalledWith(`/dashboard/projects/${projectId}?tab=setup`)
  list.unmount()

  const project = await owner.query(api.project.getProjectById, { projectId })
  const developerUserId = `sendify-setup-test-${projectId}`
  vi.mocked(usePaginatedQuery).mockReturnValue({ results: [], status: "Exhausted", loadMore: vi.fn(), isLoading: false })
  const previewArgs = { projectId, developerUserId }
  let preview = await owner.query(api.notification.getPlaygroundNotifications, previewArgs)
  vi.mocked(useParams).mockReturnValue({ projectId })
  const setupUrl = new URL(push.mock.lastCall![0], "https://dashboard.example.test")
  vi.mocked(useSearchParams).mockReturnValue(new ReadonlyURLSearchParams(setupUrl.search))
  vi.mocked(useQuery).mockImplementation((reference, args = {}) => {
    if (getFunctionName(reference) === getFunctionName(api.project.getProjectById)) return project
    if (args === "skip" || isFigureQuery(reference)) return undefined
    expect(getFunctionName(reference)).toBe(getFunctionName(api.notification.getPlaygroundNotifications))
    expect(args).toEqual(previewArgs)
    return preview
  })

  let unavailable = true
  vi.mocked(fetchAction).mockImplementation((ref, args = {}, options?: { token?: string }) => {
    if (unavailable && getFunctionName(ref) === getFunctionName(api.notification.sendNotifications)) {
      return Promise.reject(new Error("Synthetic dependency outage"))
    }
    return (options?.token === "fixture-clerk-token" ? owner : backend).action(ref, args)
  })
  vi.stubEnv("SOCKET_SERVER_URL", relayUrl)
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", "fixture-project-setup-publisher")
  let acceptedId: Id<"notifications"> | undefined
  const requestKeys: Array<string | null> = []
  const dashboardOrigin = "https://dashboard.example.test"
  const hostOrigin = "https://host.example.test"
  vi.stubEnv("SENDIFY_EMBED_ORIGINS", hostOrigin)
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === `${relayUrl}/send-notification`) return new Response(null, { status: 204 })
    if (url === `${dashboardOrigin}/api/v1/get-notifications`) {
      expect(init.credentials).toBe("omit")
      const headers = new Headers(init.headers)
      headers.set("Origin", hostOrigin)
      const response = await recipientHistory(new Request(url, { ...init, headers, signal: undefined }))
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe(hostOrigin)
      return response
    }
    expect(url).toBe("/api/v1/send-notifications")
    const request = new NextRequest("https://dashboard.example.test/api/v1/send-notifications", {
      ...init, signal: undefined,
    })
    expect(await request.clone().json()).toMatchObject({ projectId, userIds: [developerUserId] })
    requestKeys.push(request.headers.get("Idempotency-Key"))
    const response = await send(request)
    const body = await response.clone().json()
    if (unavailable) {
      expect(response.status).toBe(500)
      expect(body).toMatchObject({ success: false, code: "SEND_ACCEPTANCE_UNAVAILABLE" })
      return response
    }
    expect(body).toMatchObject({ success: true, projectId, delivery: "queued" })
    acceptedId = body.notificationId
    return response
  })

  const details = render(<ProjectPage />)
  expect(screen.getByRole("heading", { name: created!.name })).toBeVisible()
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true")
  expect(screen.getByRole("button", { name: "Create a send key" })).toBeVisible()
  expect(screen.getByText("No test notifications yet.")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Send test notification" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Failed to accept notification")
  expect(await backend.run(({ db }) => db.query("notifications").collect())).toEqual([])
  unavailable = false
  await user.click(screen.getByRole("button", { name: "Send test notification" }))
  expect(requestKeys).toEqual([expect.any(String), requestKeys[0]])
  expect(await screen.findByText("Test accepted. Waiting for it to appear in the preview…")).toBeVisible()

  const content = "Your Sendify test notification arrived."
  preview = await owner.query(api.notification.getPlaygroundNotifications, previewArgs)
  expect(preview).toEqual([{ _id: acceptedId, content }])
  await expect(owner.query(api.notification.getPlaygroundNotifications, {
    projectId, developerUserId: "unrelated-recipient",
  })).resolves.toEqual([])
  details.rerender(<ProjectPage />)
  expect(screen.getByText("Test notification appeared in the preview.")).toHaveAttribute("role", "status")
  expect(within(screen.getByRole("region", { name: "Test inbox" })).getByRole("listitem")).toHaveTextContent(content)
  expect(await backend.run(({ db }) => db.get(ownerId))).toMatchObject({ notificationSent: 1 })
  const realMember = `${developerUserId}-other`
  await backend.run(({ db }) => db.insert("members", { projectId, developerUserId: realMember }))
  const members = await owner.query(api.project.getProjectMembers, {
    projectId, paginationOpts: { cursor: null, numItems: 50 },
  })
  expect(members.page.map((member) => member.developerUserId)).toEqual([realMember])

  details.unmount()
  render(<ProjectPage />)
  expect(screen.getByRole("heading", { name: created!.name })).toBeVisible()
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true")
  expect(within(screen.getByRole("region", { name: "Test inbox" })).getByRole("listitem")).toHaveTextContent(content)
  await user.click(screen.getByRole("tab", { name: "Settings" }))
  expect(replace).toHaveBeenCalledWith(`/dashboard/projects/${projectId}?tab=settings`, { scroll: false })
  // Mount the recipient SDK in its own React root and exercise its authenticated history request.
  const getRecipientSession = async () => {
    const response = await issueSession(new Request(`${dashboardOrigin}/api/v1/recipient-session`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(previewArgs),
    }))
    expect(response.status).toBe(200)
    return response.json()
  }
  const host = render(<NotificationFeed
    userId={developerUserId} projectId={projectId} baseUrl={dashboardOrigin} realtime={false} getRecipientSession={getRecipientSession}
  />)
  const feed = within(host.container)
  await user.click(feed.getByRole("button", { name: /^Notifications/ }))
  expect(await feed.findAllByText(content)).toHaveLength(1)
  host.unmount()
  await backend.finishInProgressScheduledFunctions()
}, 15_000)

it.each([
  { kind: "individual", open: /Send notification to /, submit: "Send notification", recipientCount: 1 },
  { kind: "bulk", open: "Send to all", submit: "Send to 50", recipientCount: 50 },
])("uses durable acceptance and reuses a lost $kind send from the recipients page", async ({
  kind, open, submit, recipientCount,
}) => {
  const backend = convexTest(schema, modules)
  const subject = `project-details-${kind}-owner`
  const owner = backend.withIdentity({ subject })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Project details fixture", email: "project-details@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Project details fixture" })
  const recipients = Array.from({ length: Math.max(2, recipientCount) }, (_, i) => `details-member-${i}`)
  const roster = kind === "bulk" ? [...recipients, recipients[0]!] : recipients
  await backend.run(async ({ db }) => {
    for (const developerUserId of roster) await db.insert("members", { projectId, developerUserId })
  })

  const content = `Project details ${kind} notification`
  const project = await owner.query(api.project.getProjectById, { projectId })
  let members = (await owner.query(api.project.getProjectMembers, {
    projectId, paginationOpts: { cursor: null, numItems: 50 },
  })).page
  let bulkAudience = await owner.query(api.project.getProjectBulkAudience, { projectId })
  const member = members[0]
  if (!project || !member || bulkAudience.length !== recipients.length) throw new Error("Project fixture is missing members")
  const expectedRecipients = recipientCount === 1 ? [member.developerUserId] : recipients
  let history = await owner.query(api.notification.getNotificationsByProject, { projectId })
  vi.mocked(useParams).mockReturnValue({ projectId })
  vi.mocked(useQuery).mockImplementation((reference, args = {}) => {
    if (args === "skip" || isFigureQuery(reference)) return undefined
    if (getFunctionName(reference) === getFunctionName(api.project.getProjectById)) return project
    if (getFunctionName(reference) === getFunctionName(api.project.getProjectBulkAudience)) return bulkAudience
    throw new Error("Unexpected project page query")
  })
  vi.mocked(usePaginatedQuery).mockImplementation((reference) => {
    if (getFunctionName(reference) === getFunctionName(api.notification.getNotificationPageByProject)) {
      return { results: history, status: "Exhausted", isLoading: false, loadMore: vi.fn() }
    }
    return { results: members, status: "Exhausted", loadMore: vi.fn(), isLoading: false }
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
      ...init, signal: undefined,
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
  const { rerender, unmount } = render(<RecipientsPage />)
  const controls = kind === "individual"
    ? within(screen.getByRole("row", { name: new RegExp(member.developerUserId) }))
    : screen
  await user.click(controls.getByRole("button", { name: open }))
  const openName = kind === "bulk" ? "Send to all" : "Send"
  let composer = within(screen.getByRole("region", { name: openName }))
  fireEvent.change(composer.getByRole("textbox", { name: "Message" }), { target: { value: content } })
  if (kind === "bulk") {
    await user.click(composer.getByRole("button", { name: "Review send" }))
    composer = within(screen.getByRole("region", { name: "Review bulk send" }))
    expect(screen.getByRole("heading", { name: "Review bulk send" })).toHaveFocus()
    expect(screen.getByRole("region", { name: "Review bulk send" })).toHaveAccessibleDescription("To 50 recipients")
    expect(composer.getByText("50 notifications")).toBeVisible()
    expect(composer.getByText(content)).toBeVisible()
    expect(requestKeys).toHaveLength(0)
    const audience = bulkAudience
    bulkAudience = audience.filter((userId) => userId !== recipients[1])
    rerender(<RecipientsPage />)
    expect(composer.getByRole("alert")).toHaveTextContent("The recipients changed")
    expect(composer.getByRole("button", { name: submit })).toBeDisabled()
    bulkAudience = audience
    rerender(<RecipientsPage />)
    await user.click(composer.getByRole("button", { name: "Close send form" }))
    expect(screen.getByRole("button", { name: open })).toHaveFocus()
    await user.click(screen.getByRole("button", { name: open }))
    composer = within(screen.getByRole("region", { name: openName }))
    expect(composer.getByRole("textbox", { name: "Message" })).toHaveValue(content)
    await user.click(composer.getByRole("button", { name: "Review send" }))
    composer = within(screen.getByRole("region", { name: "Review bulk send" }))
    expect(requestKeys).toHaveLength(0)
  }
  await user.click(composer.getByRole("button", { name: submit }))
  expect(await composer.findByRole("alert")).toHaveTextContent("Your draft is saved")
  if (kind === "bulk") {
    expect(composer.getByText(content)).toBeVisible()
    members = [...members].reverse()
    bulkAudience = [...bulkAudience].reverse()
    rerender(<RecipientsPage />)
  } else {
    expect(composer.getByRole("textbox", { name: "Message" })).toHaveValue(content)
  }
  await user.click(composer.getByRole("button", { name: submit }))
  await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith("Notification accepted", expect.anything()))

  expect(requestKeys).toEqual([expect.any(String), requestKeys[0]])
  expect(acceptanceIds).toEqual([expect.any(String), acceptanceIds[0]])
  const [notificationId] = acceptanceIds
  await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(1))
  await backend.finishInProgressScheduledFunctions()
  expect(JSON.parse(String(publish.mock.calls[0]![0].body))).toEqual({
    projectId, notificationId, userIds: [...expectedRecipients].sort(), content,
    schemaVersion: 1, outboxId: expect.any(String), attempt: 1, timestamp: expect.any(Number),
  })

  for (const developerUserId of expectedRecipients) {
    await expect(owner.query(api.notification.getPlaygroundNotifications, { projectId, developerUserId }))
      .resolves.toEqual([{ _id: notificationId, content }])
  }
  history = await owner.query(api.notification.getNotificationsByProject, { projectId })
  expect(history).toEqual([expect.objectContaining({ _id: notificationId, content, recipientCount })])
  expect(await backend.run(({ db }) => db.get(ownerId))).toMatchObject({ notificationSent: recipientCount })

  if (kind === "bulk") {
    expect(screen.getByText(/Notification accepted and queued for 50 recipients\./).closest("[role=status]")).toBeVisible()
  }
  expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument()
  unmount()
  vi.mocked(useSearchParams).mockReturnValue(new ReadonlyURLSearchParams("tab=activity"))
  render(<ProjectPage />)
  expect(screen.getAllByText(content)).toHaveLength(1)
}, 15_000)

it("recovers a project history query without losing its filter and opens the same project's test setup", async () => {
  const projectId = "history-project"
  const user = userEvent.setup()
  const project = { project: { _id: projectId, name: "History fixture" }, sendKey: { configured: false, version: 0 } }
  let tab = "history"
  let historyStatus: "LoadingFirstPage" | "Exhausted" = "LoadingFirstPage"
  let failReference = true
  vi.mocked(useParams).mockReturnValue({ projectId })
  vi.mocked(useSearchParams).mockImplementation(() => new ReadonlyURLSearchParams({ tab }))
  vi.mocked(usePaginatedQuery).mockImplementation(() => {
    const page = { results: [], loadMore: vi.fn() }
    return historyStatus === "LoadingFirstPage"
      ? { ...page, status: "LoadingFirstPage", isLoading: true }
      : { ...page, status: "Exhausted", isLoading: false }
  })
  vi.mocked(useQuery).mockImplementation((reference, args = {}) => {
    if (args === "skip") return undefined
    switch (getFunctionName(reference)) {
      case "project:getProjectById":
        return project
      case "project:getProjectStats":
      case "owner:checkExisting":
        return undefined
      case "notification:getPlaygroundNotifications":
        expect(args).toMatchObject({ projectId, developerUserId: "sendify-setup-test-history-project" })
        return []
      case "notification:getNotificationByProjectReference":
        expect(args).toMatchObject({ projectId, reference: "known-reference" })
        if (failReference) throw new Error("Synthetic upstream history trace")
        return {
          _id: "known-reference", projectId, _creationTime: Date.now(),
          content: "Matching notification", acceptedRecipientCount: 1, supportReference: "00000000-0000-4000-8000-000000000000", liveDispatch: { status: "unavailable", code: "PUBLISHER_UNAUTHORIZED" },
        }
      default:
        throw new Error("Unexpected project history fixture query")
    }
  })

  const view = render(<ProjectPage />, { onCaughtError: () => {} })
  expect(screen.getByRole("status", { name: "Loading notification history" })).toBeVisible()
  await user.type(screen.getByRole("searchbox", { name: "Notification reference" }), "known-reference")
  await user.click(screen.getByRole("button", { name: "Apply filters" }))
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load notification history for this project")
  expect(screen.queryByText("Synthetic upstream history trace")).not.toBeInTheDocument()
  expect(screen.getByRole("heading", { name: "History fixture" })).toBeVisible()
  failReference = false
  await user.click(screen.getByRole("button", { name: "Retry history" }))
  expect(screen.getByRole("searchbox", { name: "Notification reference" })).toHaveValue("known-reference")
  expect(screen.getByRole("region", { name: "History results" })).toHaveFocus()
  expect(screen.getByText("Matching notification")).toBeVisible()
  expect(screen.getByText("Accepted")).toBeVisible()
  await user.click(screen.getByText("Matching notification"))
  await user.click(screen.getByRole("button", { name: "Copy support reference" }))
  await expect(navigator.clipboard.readText()).resolves.toBe("00000000-0000-4000-8000-000000000000")
  expect(screen.getByText("Live update unavailable")).toBeVisible()
  expect(screen.getByText("Ask your integration administrator to check the relay credentials.")).toBeVisible()
  expect(screen.queryByText("Delivered")).not.toBeInTheDocument()

  historyStatus = "Exhausted"
  await user.click(screen.getByRole("button", { name: "Clear filters" }))
  expect(screen.getByText("No notifications yet")).toBeVisible()
  await user.click(screen.getByRole("button", { name: "Go to test send" }))
  expect(replace).toHaveBeenCalledWith("/dashboard/projects/history-project?tab=setup", { scroll: false })
  tab = "setup"
  view.rerender(<ProjectPage />)
  expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true")
  expect(screen.getByRole("heading", { name: "Send a test notification" })).toHaveFocus()
})
