/// <reference types="vite/client" />

import { webcrypto } from "node:crypto"
import type { AddressInfo } from "node:net"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { auth } from "@clerk/nextjs/server"
import { fetchAction, fetchMutation } from "convex/nextjs"
import { useQuery } from "convex/react"
import { getFunctionName } from "convex/server"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import PlaygroundPage from "../app/(main)/dashboard/playground/page"
import { POST as issueSession } from "../app/api/v1/recipient-session/route"
import { POST as sendNotification } from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import { startRelay } from "./relay-fixture"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn(), fetchMutation: vi.fn() }))
vi.mock("convex/react", () => ({ useMutation: vi.fn(), useQuery: vi.fn() }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it("matches the playground sender to a scoped relay recipient and recovers missed history", async () => {
  const fixture = await startRelay()
  try {
    const { backend, relay } = fixture
    const { projectId } = await fixture.project("Playground fixture project")
    const owner = backend.withIdentity({ subject: "relay-fixture-owner" })
    const projects = await owner.query(api.project.getAllProjects, {})
    const accountBalance = () => owner.query(api.owner.checkExisting, {})
    let account = await accountBalance()
    const defaultRecipient = "test-user-001"
    const changedRecipient = "other-fixture-recipient-" + "a".repeat(200)
    const ownerToken = "fixture-clerk-token"
    const dashboardOrigin = "https://dashboard.example.test"
    const relayUrl = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`
    const realFetch = globalThis.fetch
    const historyArgs = (developerUserId: string) => ({ projectId, developerUserId })
    const preview = new Map<string, Awaited<ReturnType<typeof readHistory>>>()
    const requestedSessions: string[] = []

    function readHistory(developerUserId: string) {
      return owner.query(api.notification.getPlaygroundNotifications, historyArgs(developerUserId))
    }

    vi.stubGlobal("crypto", webcrypto)
    vi.stubEnv("NEXT_PUBLIC_SOCKET_SERVER_URL", relayUrl)
    vi.stubEnv("SOCKET_SERVER_URL", relayUrl)
    vi.mocked(useQuery).mockImplementation((reference, args = {}) => {
      if (getFunctionName(reference) === getFunctionName(api.project.getAllProjects)) return projects
      if (getFunctionName(reference) === getFunctionName(api.owner.checkExisting)) return account
      const recipient = args !== "skip" && args?.projectId === projectId && args.developerUserId
      return recipient ? preview.get(recipient) ?? [] : undefined
    })
    vi.mocked(auth).mockResolvedValue({
      userId: "relay-fixture-owner",
      getToken: async () => ownerToken,
    } as Awaited<ReturnType<typeof auth>>)
    vi.mocked(fetchAction).mockImplementation((reference, args = {}, options?: { token?: string }) =>
      (options?.token === ownerToken ? owner : backend).action(reference, args),
    )
    vi.mocked(fetchMutation).mockImplementation((reference, args = {}, options?: { token?: string }) =>
      (options?.token === ownerToken ? owner : backend).mutation(reference, args),
    )

    const send = vi.fn(async (request: NextRequest) => {
      const response = await sendNotification(request)
      expect(response.ok).toBe(true)
      return response
    })
    let releaseLiveOffer: () => void = () => {}
    const liveOffer = new Promise<void>((resolve) => { releaseLiveOffer = resolve })
    const offer = vi.fn(async (url: string, init: RequestInit) => {
      await liveOffer
      const response = await realFetch(url, { ...init, signal: undefined })
      expect(response.status).toBe(200)
      return response
    })
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url === `${relayUrl}/send-notification`) return offer(url, init)
      const request = new NextRequest(`${dashboardOrigin}${url}`, { ...init, signal: undefined })
      if (url === "/api/v1/send-notifications") return send(request)
      if (url === "/api/v1/recipient-session") {
        const scope = await request.clone().json()
        expect(scope.projectId).toBe(projectId)
        requestedSessions.push(scope.developerUserId)
        return issueSession(request)
      }
      throw new Error(`Unexpected fixture request to ${url}`)
    })

    const user = userEvent.setup()
    const page = render(<PlaygroundPage />)
    await user.selectOptions(screen.getByRole("combobox", { name: "Project" }), projectId)
    const recipient = screen.getByRole("textbox", { name: "Test user ID" })
    const content = screen.getByRole("textbox", { name: "Content" })
    const sendButton = screen.getByRole("button", { name: "Send Test Notification" })

    expect(recipient).toHaveValue(defaultRecipient)
    expect(sendButton).toHaveAccessibleDescription(/uses one notification.*Remaining account quota: 500/)
    expect(screen.getByText("Playground fixture project", { selector: "strong" })).toBeVisible()
    await screen.findByText("Live preview connected.")
    expect(requestedSessions).toEqual([defaultRecipient])
    await user.type(content, "Default recipient live message")
    await user.click(screen.getByText(`Notifications for ${defaultRecipient}`))
    await user.click(sendButton)
    await screen.findByText("Accepted · waiting for receipt")
    await waitFor(() => expect(offer).toHaveBeenCalledOnce())
    expect(screen.queryByText("Received · live preview")).not.toBeInTheDocument()
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument()
    const [firstRecipient] = relay.io.sockets.sockets.values()
    firstRecipient?.emit("new-notification", { notificationId: "unrelated-live-message" })
    await user.click(screen.getByRole("button", { name: "Copy notification reference" }))
    await screen.findByText("Notification reference copied.")
    const [firstNotification] = await readHistory(defaultRecipient)
    await expect(navigator.clipboard.readText()).resolves.toBe(firstNotification?._id)
    expect(screen.getByText("Accepted · waiting for receipt")).toBeVisible()
    expect(JSON.parse(String(offer.mock.calls[0]?.[1].body))).toMatchObject({
      projectId, userIds: [defaultRecipient], content: "Default recipient live message",
    })

    await act(async () => {
      releaseLiveOffer()
      await expect(offer.mock.results[0]?.value).resolves.toMatchObject({ status: 200 })
    })
    await screen.findByText("Received · live preview")
    preview.set(defaultRecipient, await readHistory(defaultRecipient))
    account = await accountBalance()
    page.rerender(<PlaygroundPage />)
    expect(sendButton).toHaveAccessibleDescription(/Remaining account quota: 499/)
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
    expect(screen.getByRole("listitem")).toHaveTextContent("Default recipient live message")

    await user.clear(recipient)
    expect(screen.getByText("Enter a test user ID to preview notifications.")).toBeVisible()
    await user.type(recipient, "   ")
    await user.click(sendButton)
    expect(recipient).toHaveFocus()
    expect(recipient).toHaveAccessibleDescription(/Enter a test user ID/)
    expect(send).toHaveBeenCalledOnce()
    await waitFor(() => expect(relay.io.sockets.sockets.size).toBe(0))

    await user.click(recipient)
    await user.paste(changedRecipient + " ")
    await screen.findByText("Live preview connected.")
    expect(requestedSessions).toEqual([defaultRecipient, changedRecipient])
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Copy notification reference" })).not.toBeInTheDocument()
    await user.click(screen.getByText(`Notifications for ${changedRecipient}`))
    const [connected] = relay.io.sockets.sockets.values()
    expect(connected?.data.scope).toMatchObject({ projectId, developerUserId: changedRecipient })
    act(() => { connected?.disconnect(true) })
    await screen.findByText("Live preview disconnected. Check notification history or reconnect.")

    await user.clear(content)
    await user.type(content, "Changed recipient offline message")
    await user.click(sendButton)
    await screen.findByText("Accepted · waiting for receipt")
    await waitFor(() => expect(offer).toHaveBeenCalledTimes(2))
    expect(JSON.parse(String(offer.mock.calls[1]?.[1].body))).toMatchObject({
      projectId, userIds: [changedRecipient], content: "Changed recipient offline message",
    })
    await expect(offer.mock.results[1]?.value).resolves.toMatchObject({ status: 200 })
    const history = await readHistory(changedRecipient)
    expect(history).toEqual([{ _id: expect.any(String), content: "Changed recipient offline message" }])
    await user.click(screen.getByRole("button", { name: "Reconnect live preview" }))
    await screen.findByText("Live preview connected.")
    preview.set(changedRecipient, history)
    account = await accountBalance()
    page.rerender(<PlaygroundPage />)
    expect(sendButton).toHaveAccessibleDescription(/Remaining account quota: 498/)

    expect(screen.getByText("Accepted · available in preview history")).toBeVisible()
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
    expect(screen.getByRole("listitem")).toHaveTextContent("Changed recipient offline message")
    expect(screen.queryByText("Received · live preview")).not.toBeInTheDocument()
    expect(await readHistory(defaultRecipient)).toEqual(preview.get(defaultRecipient))
  } finally {
    cleanup()
    await fixture.close()
  }
}, 15_000)
