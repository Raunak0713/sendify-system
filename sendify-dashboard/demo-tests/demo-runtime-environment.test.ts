/// <reference types="vite/client" />

import { convexTest } from "convex-test"
import type { ConvexReactClient } from "convex/react"
import { convexToJson } from "convex/values"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import { POST as send } from "../../sendify-test/app/api/v1/send-notifications/route"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

const { connect } = vi.hoisted(() => ({ connect: vi.fn<(client: ConvexReactClient) => void>() }))
vi.mock("convex/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("convex/react")>()
  return {
    ...actual,
    ConvexReactClient: class extends actual.ConvexReactClient {
      constructor(...args: ConstructorParameters<typeof actual.ConvexReactClient>) {
        super(...args)
        connect(this)
      }
    },
  }
})

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: "fixture-owner", getToken: async () => "fixture-owner-token" }),
}))

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")

afterEach(() => {
  connect.mockClear()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it("uses the deployment's own Clerk issuer without a shared fallback", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", undefined)
  await expect(import("../../sendify-test/convex/auth.config")).rejects.toThrow("CLERK_JWT_ISSUER_DOMAIN")

  vi.resetModules()
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.fixture.test")
  const { default: auth } = await import("../../sendify-test/convex/auth.config")
  expect(auth.providers).toEqual([{ domain: "https://clerk.fixture.test", applicationID: "convex" }])
})

it.each([undefined, "https://convex.fixture.test/wrong", "wss://convex.fixture.test"])(
  "stops REST and realtime before contacting Convex when the origin is missing or invalid (%s)",
  async deployment => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", deployment)
    const fetch = vi.fn()
    const socket = vi.fn()
    vi.stubGlobal("fetch", fetch)
    vi.stubGlobal("WebSocket", socket)

    await expect(import("../../sendify-test/providers/ConvexClerkProvider")).rejects.toThrow("NEXT_PUBLIC_CONVEX_URL")
    const response = await send(new NextRequest("http://localhost/api/v1/send-notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: "fixture-project", userIds: ["fixture-recipient"], content: "Fixture message" }),
    }))
    expect(response.status).toBe(500)
    expect(fetch).not.toHaveBeenCalled()
    expect(socket).not.toHaveBeenCalled()
    expect(connect).not.toHaveBeenCalled()
  },
)

it("delivers the REST acceptance ID in the same deployment’s reactive inbox update and durable history", async () => {
  const deployment = "https://convex.fixture.test"
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", deployment)
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner" })
  const recipient = backend.withIdentity({ subject: "fixture-recipient" })
  await owner.mutation(api.owner.createOwner, { name: "Fixture", email: "owner@example.test", profileImg: "" })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Fixture inbox" })
  const input = { projectId, userIds: ["fixture-recipient"], content: "Fixture message" }

  const fixtureFetch = vi.fn(async (target: string, init: RequestInit) => {
    expect(target).toBe(`${deployment}/api/mutation`)
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture-owner-token")
    expect(JSON.parse(String(init.body))).toMatchObject({ path: "notification:createNotifications", args: [input] })
    const value = await owner.mutation(api.notification.createNotifications, input)
    return Response.json({ status: "success", value })
  })
  vi.stubGlobal("fetch", fixtureFetch)

  const opened: FixtureSocket[] = []
  const querySets: {
    baseVersion: number
    newVersion: number
    modifications: { type: string; queryId: number; udfPath: string; args: unknown[] }[]
  }[] = []
  class FixtureSocket {
    onopen?: () => void
    onclose?: () => void
    onmessage?: (event: { data: string }) => void
    constructor(public readonly address: string) {
      opened.push(this)
      queueMicrotask(() => this.onopen?.())
    }
    send(data: string) {
      const message = JSON.parse(data)
      if (message.type === "ModifyQuerySet") querySets.push(message)
    }
    close() { this.onclose?.() }
  }
  vi.stubGlobal("WebSocket", FixtureSocket)
  await import("../../sendify-test/providers/ConvexClerkProvider")
  expect(connect).toHaveBeenCalledTimes(1)
  const client = connect.mock.calls[0][0]
  const inbox = client.watchQuery(api.member.getNotifications, { projectId })
  const update = vi.fn()
  const unsubscribe = inbox.onUpdate(update)

  try {
    const response = await send(new NextRequest("http://localhost/api/v1/send-notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }))
    expect(response.status).toBe(200)
    const { notificationId } = await response.json()
    expect(fixtureFetch).toHaveBeenCalledTimes(1)
    expect(opened.map(socket => new URL(socket.address).origin)).toEqual(["wss://convex.fixture.test"])
    expect(querySets).toHaveLength(1)
    const { baseVersion, newVersion, modifications } = querySets[0]
    expect(modifications).toMatchObject([{ type: "Add", udfPath: "member:getNotifications", args: [{ projectId }] }])

    const rows = await recipient.query(api.member.getNotifications, { projectId })
    expect(rows).toMatchObject([{ _id: notificationId, projectId, content: input.content }])
    opened[0].onmessage?.({
      data: JSON.stringify({
        type: "Transition",
        startVersion: { querySet: baseVersion, ts: "AAAAAAAAAAA=", identity: 0 },
        endVersion: { querySet: newVersion, ts: "AQAAAAAAAAA=", identity: 0 },
        modifications: [{ type: "QueryUpdated", queryId: modifications[0].queryId, value: convexToJson(rows), logLines: [], journal: null }],
      }),
    })
    expect(update).toHaveBeenCalledTimes(1)
    expect(inbox.localQueryResult()).toEqual(rows)
    expect(await recipient.query(api.member.getNotifications, { projectId })).toEqual(rows)
  } finally {
    unsubscribe()
    await client.close()
  }
})
