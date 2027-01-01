// @vitest-environment node

import { expect, it } from "vitest"
import { internal } from "../convex/_generated/api"
import { connect, startRelay } from "./relay-fixture"

it("publishes a one-way offer without recording device receipt or read state", async () => {
  const { backend, project, session, client, job, claim, publish, close } = await startRelay()
  try {
    const { projectId } = await project("Offer semantics")
    const recipient = "offer-recipient"
    const { token } = await session(projectId, recipient, 29)
    const socket = client({ recipientSession: token })
    await connect(socket)

    const outboxId = await job(projectId, recipient, "A live offer")
    const publication = await claim(outboxId)
    const beforeOffer = await backend.run(async ({ db }) => {
      const memberId = await db.insert("members", { projectId, developerUserId: recipient })
      const linkId = await db.insert("notificationMembers", {
        projectId, memberId, notificationId: publication.notificationId,
      })
      return {
        notification: await db.get(publication.notificationId),
        recipientLink: await db.get(linkId),
      }
    })
    const offer = new Promise<unknown[]>((resolve) => {
      socket.once("new-notification", (...args: unknown[]) => resolve(args))
    })
    const response = await publish(publication)
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result).toMatchObject({ notificationId: publication.notificationId })
    expect(result).not.toHaveProperty("receivedAt")
    expect(result).not.toHaveProperty("readAt")
    // A one-way Socket.IO event carries only its payload, without an ACK callback.
    await expect(offer).resolves.toEqual([
      expect.objectContaining({ notificationId: publication.notificationId }),
    ])

    await backend.mutation(internal.outbox.complete, { outboxId, attempt: publication.attempt, published: true })
    const afterward = await backend.run(async ({ db }) => ({
      publication: await db.get(outboxId),
      notification: await db.get(publication.notificationId),
      recipientLinks: await db.query("notificationMembers").collect(),
    }))
    expect(afterward.publication).toMatchObject({ publishedAt: expect.any(Number) })
    expect(afterward.publication).not.toHaveProperty("receivedAt")
    expect(afterward.publication).not.toHaveProperty("readAt")
    expect(afterward.notification).toEqual(beforeOffer.notification)
    expect(afterward.recipientLinks).toEqual([beforeOffer.recipientLink])
  } finally {
    await close()
  }
}, 15_000)
