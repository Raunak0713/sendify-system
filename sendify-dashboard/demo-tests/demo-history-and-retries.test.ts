/// <reference types="vite/client" />

import { convexTest } from "convex-test"
import { expect, it } from "vitest"
import { api } from "../../sendify-test/convex/_generated/api"
import schema from "../../sendify-test/convex/schema"

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts")

it("stores only the verified identity and clears profile data from older owner records", async () => {
  const backend = convexTest(schema, modules)
  const owner = backend.withIdentity({ subject: "fixture-owner", name: "Fixture", email: "fixture@example.test" })
  const legacyId = await backend.run(({ db }) => db.insert("owners", {
    clerkId: "fixture-owner", name: "Supplied name", email: "supplied@example.test", profileImg: "supplied",
  }))
  expect(await owner.mutation(api.owner.createOwner, {})).toBe(legacyId)
  await backend.withIdentity({ subject: "new-owner", email: "new@example.test" }).mutation(api.owner.createOwner, {})
  const supplied = { clerkId: "new-owner", email: "forged@example.test" }
  await expect(owner.mutation(api.owner.createOwner, supplied as unknown as Record<string, never>)).rejects.toThrow()

  const owners = await backend.run(({ db }) => db.query("owners").collect())
  expect(owners.map(({ _id, _creationTime, ...fields }) => fields)).toEqual([{ clerkId: "fixture-owner" }, { clerkId: "new-owner" }])
})
