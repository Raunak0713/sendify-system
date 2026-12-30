/// <reference types="vite/client" />

import { createHash } from "node:crypto"
import type { AddressInfo } from "node:net"
import { convexTest } from "convex-test"
import { io, type Socket } from "socket.io-client"
import { vi } from "vitest"
import { createRelay, type Publication } from "../../sendify-socket/src/relay"
import { api, internal } from "../convex/_generated/api"
import type { Id } from "../convex/_generated/dataModel"
import schema from "../convex/schema"

const modules = import.meta.glob("../convex/**/*.ts")
export const fixturePublisher = "relay-fixture-service-publisher"

export async function startRelay() {
  vi.stubEnv("SOCKET_PUBLISHER_TOKEN", fixturePublisher)
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "relay-fixture-owner" })
  await owner.mutation(api.owner.createOwner, {
    name: "Relay fixture", email: "relay-fixture@example.test", profileImg: "",
  })
  const project = (name: string) => owner.mutation(api.project.createProject, { name })
  const relay = createRelay({
    frontendOrigin: "*",
    publisherToken: fixturePublisher,
    resolveRecipient: (recipientSessionToken) =>
      backend.action(api.notification.resolveRelayRecipientSession, { recipientSessionToken }),
    authorizePublication: (publication) =>
      backend.action(api.outbox.authorizePublication, { publisherToken: fixturePublisher, publication }),
  })
  await new Promise<void>((resolve, reject) => {
    relay.server.once("error", reject)
    relay.server.listen(0, "127.0.0.1", resolve)
  })
  const relayUrl = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`
  const sockets: Socket[] = []

  async function session(projectId: Id<"projects">, developerUserId: string, fixtureByte: number) {
    const token = Buffer.alloc(32, fixtureByte).toString("base64url")
    const tokenDigest = createHash("sha256").update(token).digest("hex")
    await owner.mutation(api.recipientSession.createRecipientSession, { projectId, developerUserId, tokenDigest })
    return { token, tokenDigest }
  }

  function client(auth: Record<string, string> = {}) {
    const socket = io(relayUrl, { auth, autoConnect: false, forceNew: true, reconnection: false, transports: ["websocket"] })
    sockets.push(socket)
    return socket
  }

  async function job(projectId: Id<"projects">, developerUserId: string, content: string) {
    return backend.run(async ({ db }) => {
      const notificationId = await db.insert("notifications", { projectId, content })
      return db.insert("notificationOutbox", {
        projectId, notificationId, userIds: [developerUserId], attempts: 0, nextAttemptAt: Date.now(),
      })
    })
  }

  async function claim(outboxId: Id<"notificationOutbox">) {
    const pending = await backend.mutation(internal.outbox.claim, { outboxId })
    if (!pending) throw new Error("Fixture publication was not claimed")
    return { ...pending.payload, outboxId, attempt: pending.attempt }
  }

  function publish(publication: Publication, bearer: string | null = fixturePublisher) {
    return fetch(`${relayUrl}/send-notification`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(bearer === null ? {} : { Authorization: `Bearer ${bearer}` }),
      },
      body: JSON.stringify(publication),
    })
  }

  async function close() {
    for (const socket of sockets) socket.disconnect()
    await relay.io.close()
    vi.unstubAllEnvs()
  }

  return { backend, relay, relayUrl, project, session, client, job, claim, publish, close }
}

export function connect(socket: Socket) {
  return new Promise<void>((resolve, reject) => {
    const onConnect = () => {
      socket.off("connect_error", onError)
      resolve()
    }
    const onError = (error: Error) => {
      socket.off("connect", onConnect)
      reject(error)
    }
    socket.once("connect", onConnect)
    socket.once("connect_error", onError)
    socket.connect()
  })
}
