import { expect, it } from "vitest"
import contract from "../../../sendify-socket/tests/fixtures/contract.json"
import { parseLiveNotification } from "../payloads"

const { schemaVersion, timestamp, ...displayed } = contract.event
const expected = { ...displayed, creationTime: timestamp, timestamp: new Date(timestamp).toISOString() }

it("displays the relay's current event, an unversioned one, and one with a new optional field", () => {
  expect(schemaVersion).toBe(1)
  for (const event of [contract.event, { ...displayed, timestamp }, { ...contract.event, addedLater: { nested: true } }]) {
    expect(parseLiveNotification(event)).toStrictEqual(expected)
  }
})
