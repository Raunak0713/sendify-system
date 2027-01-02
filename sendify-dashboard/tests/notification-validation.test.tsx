/// <reference types="vite/client" />

import { auth } from "@clerk/nextjs/server"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { fetchAction } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import { POST } from "../app/api/v1/send-notifications/route"
import { ProjectNotificationComposer } from "../components/ProjectNotificationComposer"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const modules = import.meta.glob("../convex/**/*.ts")
const subject = "fixture-notification-validation-owner"
const token = "fixture-validation-token"
const relayUrl = "https://relay.notification-validation.example.test"
const route = "https://dashboard.example.test/api/v1/send-notifications"
const recipient = "notification-validation-recipient"
const urlPrefix = "https://example.test/"
const limitUrl = urlPrefix.padEnd(512, "a")
const limitRecipients = Array.from({ length: 100 }, (_, index) => `recipient-${index}`)
const message = "Fixture notification"

const rejectedDrafts = [
  { name: "empty content", draft: { content: "" }, field: "Message" },
  { name: "whitespace content", draft: { content: " \t " }, field: "Message" },
  { name: "oversized content", draft: { content: "a".repeat(281) }, field: "Message" },
  {
    name: "oversized label",
    draft: { content: message, buttonText: "a".repeat(65), buttonUrl: urlPrefix },
    field: "Button text (optional)",
  },
  {
    name: "oversized URL",
    draft: { content: message, buttonText: "Details", buttonUrl: limitUrl + "a" },
    field: "Button URL (optional)",
  },
  {
    name: "text without URL",
    draft: { content: message, buttonText: "Details", buttonUrl: "" },
    field: "Button URL (optional)",
  },
  {
    name: "URL without text",
    draft: { content: message, buttonText: " ", buttonUrl: urlPrefix },
    field: "Button text (optional)",
  },
  {
    name: "relative URL",
    draft: { content: message, buttonText: "Details", buttonUrl: "/details" },
    field: "Button URL (optional)",
  },
  {
    name: "unsupported protocol",
    draft: { content: message, buttonText: "Details", buttonUrl: "ftp://example.test/" },
    field: "Button URL (optional)",
  },
]

const exactDraft = { content: "a".repeat(280), buttonText: "b".repeat(64), buttonUrl: limitUrl }
const acceptedDrafts = [
  {
    name: "trimmed draft with an empty action",
    draft: { content: ` ${message} `, buttonText: " ", buttonUrl: " " },
    expected: { content: message },
  },
  { name: "exact length limits", draft: exactDraft, expected: exactDraft },
]

const audiences = [
  { name: "zero recipients", userIds: [], error: "No recipients are available" },
  { name: "too many recipients", userIds: [...limitRecipients, "extra"], error: "up to 100 recipients" },
]

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function mountComposer(memberIds?: string[]) {
  const onClose = vi.fn()
  render(<ProjectNotificationComposer
    projectId="fixture-project"
    target={memberIds ? { kind: "bulk" } : { kind: "individual", memberId: "fixture-member", userId: recipient }}
    memberIds={memberIds ?? [recipient]}
    isSending={false}
    onSendingChange={vi.fn()}
    onClose={onClose}
    restoreFocus={vi.fn()}
    onBulkAccepted={vi.fn()}
  />)
  return onClose
}

function enterDraft({ content, buttonText, buttonUrl }: typeof rejectedDrafts[number]["draft"]) {
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: content } })
  if (buttonText !== undefined) {
    fireEvent.change(screen.getByLabelText("Button text (optional)"), { target: { value: buttonText } })
  }
  if (buttonUrl !== undefined) {
    fireEvent.change(screen.getByLabelText("Button URL (optional)"), { target: { value: buttonUrl } })
  }
}

it.each(rejectedDrafts)("marks the relevant composer field and keeps the $name draft", ({ draft, field }) => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  const onClose = mountComposer()
  enterDraft(draft)
  fireEvent.click(screen.getByRole("button", { name: "Send notification" }))

  const control = screen.getByLabelText(field)
  expect(control).toHaveAttribute("aria-invalid", "true")
  expect(control).toHaveAccessibleDescription(expect.stringContaining(screen.getByRole("alert").textContent!))
  expect(screen.getByLabelText("Message")).toHaveValue(draft.content)
  expect(fetch).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

it.each(acceptedDrafts)("submits the normalized composer payload for $name", async ({ draft, expected }) => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
    success: true, notificationId: "fixture-notification", delivery: "queued",
  }))
  vi.stubGlobal("fetch", fetch)
  const onClose = mountComposer()
  enterDraft(draft)
  fireEvent.click(screen.getByRole("button", { name: "Send notification" }))

  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(fetch).toHaveBeenCalledOnce()
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1].body))).toEqual({
    projectId: "fixture-project", userIds: [recipient], ...expected,
  })
})

it.each([
  () => Response.json({ success: true, notificationId: "", delivery: "queued" }),
  () => new Response("<html>Proxy error</html>", { status: 502 }),
])("keeps the composer open if the send response cannot confirm acceptance", async (unconfirmedResponse) => {
  vi.stubGlobal("fetch", vi.fn(unconfirmedResponse))
  const onClose = mountComposer()
  enterDraft({ content: message })
  fireEvent.click(screen.getByRole("button", { name: "Send notification" }))

  expect(await screen.findByRole("alert")).toHaveTextContent("We could not confirm acceptance")
  expect(screen.getByRole("textbox", { name: /message/i })).toHaveValue(message)
  expect(onClose).not.toHaveBeenCalled()
})

it.each(audiences)("blocks bulk review for $name", ({ userIds, error }) => {
  mountComposer(userIds)
  enterDraft({ content: message })

  expect(screen.getByRole("alert")).toHaveTextContent(error)
  expect(screen.getByRole("button", { name: "Review send" })).toBeDisabled()
})

it("reviews the exact maximum bulk audience", () => {
  mountComposer(limitRecipients)
  enterDraft({ content: message })
  fireEvent.click(screen.getByRole("button", { name: "Review send" }))

  expect(screen.getByRole("heading", { name: "Review bulk send" })).toBeVisible()
  expect(screen.getByRole("button", { name: "Send to 100" })).toBeEnabled()
})

it("rejects matching drafts, invalid recipient bounds, and malformed JSON before persistence or dispatch", async () => {
  const { backend, ownerId, projectId, relay } = await configureSendFixture()
  const rejectedRecipients = [
    ...audiences.map(({ userIds }) => userIds),
    [""],
    [" \t "],
    ["a".repeat(257)],
  ]
  const requests = [
    ...rejectedDrafts.map(({ draft }) => JSON.stringify({ ...draft, projectId, userIds: [recipient] })),
    ...rejectedRecipients.map((userIds) => JSON.stringify({ projectId, userIds, content: message })),
    '{"content":',
  ]

  for (const body of requests) {
    const response = await POST(sendRequest(body))
    expect(response.status, body).toBe(400)
    expect(await response.json()).toMatchObject({ success: false, error: "Invalid send request" })
  }
  expect(fetchAction).not.toHaveBeenCalled()
  expect(relay).not.toHaveBeenCalled()
  await expect(backend.run(({ db }) => db.query("notifications").collect())).resolves.toEqual([])
  await expect(backend.run(({ db }) => db.query("notificationOutbox").collect())).resolves.toEqual([])
  await expect(backend.run(({ db }) => db.get(ownerId))).resolves.toMatchObject({ notificationSent: 0 })
})

it("persists the same normalized drafts and the exact HTTP recipient bounds", async () => {
  const { backend, ownerId, projectId } = await configureSendFixture()
  const userIds = ["x".repeat(256), ...limitRecipients.slice(1)]

  for (const { draft, expected } of acceptedDrafts) {
    const response = await POST(sendRequest(JSON.stringify({ ...draft, projectId, userIds })))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({ success: true, delivery: "queued" })
    const stored = await backend.run(({ db }) => db.query("notifications").collect())
    const notification = stored.find(({ _id }) => _id === body.notificationId)
    expect(notification).toBeDefined()
    expect({
      content: notification?.content,
      ...(notification?.buttonText ? { buttonText: notification.buttonText } : {}),
      ...(notification?.buttonUrl ? { buttonUrl: notification.buttonUrl } : {}),
    }).toEqual(expected)
  }

  const outbox = await backend.run(({ db }) => db.query("notificationOutbox").collect())
  expect(outbox.map((entry) => entry.userIds)).toEqual([userIds, userIds])
  await expect(backend.run(({ db }) => db.get(ownerId))).resolves.toMatchObject({ notificationSent: 200 })
  await backend.finishInProgressScheduledFunctions()
})

function sendRequest(body: string) {
  return new NextRequest(route, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.123" },
    body,
  })
}

async function configureSendFixture() {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Validation fixture", email: "validation@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Validation fixture" })
  vi.mocked(auth).mockResolvedValue({
    userId: subject, getToken: async () => token,
  } as Awaited<ReturnType<typeof auth>>)
  vi.mocked(fetchAction).mockImplementation((reference, args = {}, options?: { token?: string }) => {
    expect(options?.token).toBe(token)
    return owner.action(reference, args)
  })
  vi.stubEnv("SOCKET_SERVER_URL", relayUrl)
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", "fixture-validation-publisher")
  const relay = vi.fn(async (url: string) => {
    expect(url).toBe(`${relayUrl}/send-notification`)
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal("fetch", relay)
  return { backend, ownerId, projectId, relay }
}
