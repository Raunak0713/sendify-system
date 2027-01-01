const assert = require("node:assert/strict")
const { test } = require("node:test")
const { parsePublication } = require("../dist/publication")

test("publication parser preserves first-seen recipient order and rejects invalid attempts", () => {
  const publication = {
    outboxId: "fixture-outbox",
    attempt: 1,
    projectId: "fixture-project",
    notificationId: "fixture-notification",
    userIds: ["first", "second", "first"],
    content: "Synthetic notification",
  }

  assert.deepEqual(parsePublication(publication)?.userIds, ["first", "second"])
  assert.equal(parsePublication({ ...publication, attempt: "1" }), null)
})
