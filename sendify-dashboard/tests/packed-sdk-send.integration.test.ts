// @vitest-environment node
/// <reference types="vite/client" />

import { execFile } from "node:child_process"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { dirname } from "node:path"
import { promisify } from "node:util"
import { auth } from "@clerk/nextjs/server"
import { fetchAction } from "convex/nextjs"
import { convexTest } from "convex-test"
import { NextRequest } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import { POST } from "../app/api/v1/send-notifications/route"
import { api } from "../convex/_generated/api"
import schema from "../convex/schema"

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }))
vi.mock("convex/nextjs", () => ({ fetchAction: vi.fn() }))

const modules = import.meta.glob("../convex/**/*.ts")
const consumerRoot = process.env.SENDIFY_TEST_PACKAGE
  ? dirname(dirname(process.env.SENDIFY_TEST_PACKAGE))
  : undefined
const runNode = promisify(execFile)

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it.skipIf(!consumerRoot)("sends from a separately installed SDK over HTTP with the canonical acceptance and error contract", async () => {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "packed-sdk-fixture-owner" })
  const ownerId = await owner.mutation(api.owner.createOwner, {
    name: "Packed SDK fixture", email: "packed-sdk@example.test", profileImg: "",
  })
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Packed SDK consumer" })
  const { apiKey } = await owner.action(api.project.issueSendKey, { projectId, expectedVersion: 0 })
  const developerUserId = "packed-sdk-recipient"
  const content = "Accepted by the real send contract"

  const relay = createServer((_request, response) => response.writeHead(204).end())
  const wire: Array<{ status: number; body: unknown; cookie: string | null }> = []
  const gateway = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of incoming) chunks.push(chunk)
      const headers = new Headers()
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value !== undefined) headers.set(name, String(value))
      }
      const url = new URL(incoming.url ?? "/", `http://${incoming.headers.host}`)
      if (incoming.method !== "POST" || url.pathname !== "/api/v1/send-notifications") {
        outgoing.writeHead(404).end()
        return
      }

      const response = await POST(new NextRequest(url, {
        method: incoming.method, headers, body: Buffer.concat(chunks).toString(),
      }))
      const body = await response.text()
      wire.push({ status: response.status, body: JSON.parse(body), cookie: headers.get("Cookie") })
      outgoing.writeHead(response.status, Object.fromEntries(response.headers)).end(body)
    } catch (error) {
      outgoing.destroy(error instanceof Error ? error : undefined)
    }
  })

  const listen = (server: typeof gateway) => new Promise<string>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))
  })
  const close = (server: typeof gateway) => new Promise<void>((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections()
  })

  try {
    vi.stubEnv("SOCKET_SERVER_URL", await listen(relay))
    vi.stubEnv("SOCKET_PUBLISHER_TOKEN", "fixture-packed-sdk-publisher")
    vi.mocked(fetchAction).mockImplementation((...parameters) => {
      const [reference, args = {}] = parameters
      return backend.action(reference, args)
    })
    const baseUrl = await listen(gateway)
    const { stdout } = await runNode(process.execPath, [
      "--input-type=commonjs",
      "--eval",
      `
      const { Sendify } = require("sendify")
      const [baseUrl, apiKey, projectId, recipient, content] = process.argv.slice(1)
      const sdk = new Sendify(apiKey, projectId, { baseUrl, allowInsecureLoopback: true })
      const intent = { idempotencyKey: "packed-sdk-consumer-intent" }
      async function run() {
        const sent = await sdk.sendNotifications([recipient], content, undefined, undefined, intent)
        const replay = await sdk.sendNotifications([recipient], content, undefined, undefined, intent)
        let invalid
        try {
          await sdk.sendNotifications([recipient], "x".repeat(281))
        } catch (error) {
          invalid = error.message
        }
        process.stdout.write(JSON.stringify({ sent, replay, invalid }))
      }
      run().catch((error) => {
        process.stderr.write(error.message + "\\n")
        process.exitCode = 1
      })
      `,
      baseUrl, apiKey, projectId, developerUserId, content,
    ], { cwd: consumerRoot, timeout: 10_000 })

    const { sent, replay, invalid } = JSON.parse(stdout)
    const accepted = { projectId, notificationId: expect.any(String), delivery: "queued" }
    expect(sent).toMatchObject({ success: true, ...accepted })
    expect(replay).toEqual(sent)
    expect(invalid).toBe("Sendify: Failed to send notification (400): Bad Request")
    const { notificationId } = sent
    const success = {
      success: true, ...accepted, notificationId, data: { ...accepted, notificationId },
    }
    expect(wire).toEqual([
      { status: 200, body: success, cookie: null },
      { status: 200, body: success, cookie: null },
      { status: 400, body: { success: false, error: "Invalid send request" }, cookie: null },
    ])
    expect(auth).not.toHaveBeenCalled()

    await expect(owner.query(api.notification.getPlaygroundNotifications, { projectId, developerUserId }))
      .resolves.toEqual([{ _id: notificationId, content }])
    expect(await backend.run(({ db }) => db.get(ownerId))).toMatchObject({ notificationSent: 1 })
    await backend.finishInProgressScheduledFunctions()
  } finally {
    await Promise.all([close(gateway), close(relay)])
  }
}, 15_000)
