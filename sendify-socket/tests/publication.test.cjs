const assert = require("node:assert/strict")
const { test } = require("node:test")
const { PUBLICATION_SCHEMA_VERSION, parsePublication, toNotificationEvent } = require("../dist/publication")

const required = {
  outboxId: "fixture-outbox",
  attempt: 1,
  projectId: "fixture-project",
  notificationId: "fixture-notification",
  userIds: ["first", "second", "first"],
  content: "Synthetic notification",
}
const action = { buttonText: "Open", buttonUrl: "https://app.example.test/items/1" }

test("publication parser preserves first-seen recipient order and rejects invalid attempts", () => {
  assert.deepEqual(parsePublication(required)?.userIds, ["first", "second"])
  assert.equal(parsePublication({ ...required, attempt: "1" }), null)
})

test("publication parser accepts the current and unversioned formats and rejects other versions", () => {
  const unversioned = parsePublication(required)
  assert.deepEqual(parsePublication({ ...required, schemaVersion: PUBLICATION_SCHEMA_VERSION }), unversioned)
  // Convex authorizes the publication with exact arguments, so the envelope version stays out of it.
  assert.equal("schemaVersion" in unversioned, false)
  for (const schemaVersion of [0, 2, "1", null]) {
    assert.equal(parsePublication({ ...required, schemaVersion }), null, `version ${schemaVersion}`)
  }
})

test("each required field must be present", () => {
  for (const field of Object.keys(required)) {
    const { [field]: _omitted, ...rest } = required
    assert.equal(parsePublication(rest), null, field)
  }
  for (const body of [undefined, null, [], "publication", 1]) assert.equal(parsePublication(body), null)
})

test("optional fields are kept when supplied and absent when omitted", () => {
  const plain = parsePublication(required)
  assert.equal(plain.timestamp, undefined)
  assert.equal(plain.buttonText, undefined)
  assert.equal(plain.buttonUrl, undefined)
  assert.deepEqual(parsePublication({ ...required, ...action, timestamp: 1_700_000_000_000 }), {
    ...plain, ...action, timestamp: 1_700_000_000_000,
  })
  assert.equal(parsePublication({ ...required, buttonText: action.buttonText }), null)
  assert.equal(parsePublication({ ...required, buttonUrl: action.buttonUrl }), null)
  assert.equal(parsePublication({ ...required, ...action, buttonUrl: "javascript:alert(1)" }), null)
})

test("bounded fields accept their limit and reject one more", () => {
  const url = (length) => "https://app.example.test/".padEnd(length, "a")
  const bounds = {
    outboxId: [128, (n) => "o".repeat(n)],
    projectId: [128, (n) => "p".repeat(n)],
    notificationId: [128, (n) => "n".repeat(n)],
    content: [280, (n) => "c".repeat(n)],
    buttonText: [64, (n) => "b".repeat(n)],
    buttonUrl: [512, url],
    userIds: [100, (n) => Array.from({ length: n }, (_, index) => `reader-${index}`)],
  }
  for (const [field, [limit, value]] of Object.entries(bounds)) {
    assert.ok(parsePublication({ ...required, ...action, [field]: value(limit) }), `${field} at its limit`)
    assert.equal(parsePublication({ ...required, ...action, [field]: value(limit + 1) }), null, `${field} over its limit`)
  }
  assert.ok(parsePublication({ ...required, userIds: ["r".repeat(256)] }))
  assert.equal(parsePublication({ ...required, userIds: ["r".repeat(257)] }), null)
  assert.equal(parsePublication({ ...required, userIds: [] }), null)
})

test("the live event carries the version and only recipient-facing fields", () => {
  const event = toNotificationEvent(parsePublication({ ...required, ...action, timestamp: 1_700_000_000_000 }))
  assert.deepEqual(event, {
    schemaVersion: PUBLICATION_SCHEMA_VERSION,
    notificationId: required.notificationId,
    content: required.content,
    ...action,
    timestamp: 1_700_000_000_000,
  })
})
