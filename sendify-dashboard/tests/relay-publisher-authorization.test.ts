// @vitest-environment node

import { expect, it } from "vitest"
import { api, internal } from "../convex/_generated/api"
import { connect, startRelay } from "./relay-fixture"

it("only fans out a matching, actively claimed publication from the configured publisher", async () => {
  const fixture = await startRelay()
  const { backend, project, session, client, job, claim, publish } = fixture
  try {
    const { projectId } = await project("Authorized project")
    const { projectId: otherProject } = await project("Other project")
    const recipient = "verified-subscriber"
    const { token } = await session(projectId, recipient, 25)
    const socket = client({ recipientSession: token })
    const deliveries: unknown[] = []
    socket.on("new-notification", (delivery) => deliveries.push(delivery))
    await connect(socket)

    const outboxId = await job(projectId, recipient, "Canonical fixture content")
    const first = await claim(outboxId)
    expect((await publish(first, null)).status).toBe(401)
    expect((await publish(first, token)).status).toBe(401)
    await expect(backend.action(api.outbox.authorizePublication, {
      publisherToken: token, publication: first,
    })).resolves.toBe(false)

    expect((await publish({ ...first, projectId: otherProject })).status).toBe(403)
    expect((await publish({ ...first, userIds: ["unassociated-recipient"] })).status).toBe(403)
    const changed = await publish({ ...first, content: "Different content" })
    expect(changed.status).toBe(403)
    expect(await changed.json()).toEqual({ error: "Publication not authorized" })

    await backend.run(({ db }) => db.patch(outboxId, { claimExpiresAt: Date.now() - 1 }))
    expect((await publish(first)).status).toBe(403)
    await backend.mutation(internal.outbox.complete, { outboxId, attempt: first.attempt, published: false })
    expect((await publish(first)).status).toBe(403)

    await backend.run(({ db }) => db.patch(outboxId, { nextAttemptAt: Date.now() - 1 }))
    const retry = await claim(outboxId)
    expect(retry).toMatchObject({ notificationId: first.notificationId, attempt: 2 })
    expect((await publish(first)).status).toBe(403)

    const delivered = new Promise((resolve) => socket.once("new-notification", resolve))
    const accepted = await publish(retry)
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toMatchObject({ notificationId: first.notificationId })
    await expect(delivered).resolves.toEqual({ notificationId: first.notificationId, content: first.content })

    await backend.mutation(internal.outbox.complete, { outboxId, attempt: retry.attempt, published: true })
    expect((await publish(retry)).status).toBe(403)
    expect(deliveries).toEqual([{ notificationId: first.notificationId, content: first.content }])
  } finally {
    await fixture.close()
  }
})
