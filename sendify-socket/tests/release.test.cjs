const assert = require("node:assert/strict")
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs")
const { tmpdir } = require("node:os")
const { join } = require("node:path")
const { test } = require("node:test")
const { readRevision } = require("../dist/release")

test("the running revision comes from the release record, then the host, and is never guessed", () => {
  const directory = mkdtempSync(join(tmpdir(), "sendify-relay-revision-"))
  const record = join(directory, "release.json")
  const [packaged, hosted] = ["a".repeat(40), "b".repeat(40)]
  try {
    assert.equal(readRevision({}, record), "unknown")
    assert.equal(readRevision({ RENDER_GIT_COMMIT: "main" }, record), "unknown")
    assert.equal(readRevision({ RENDER_GIT_COMMIT: hosted }, record), hosted)
    writeFileSync(record, JSON.stringify({ revision: packaged }))
    assert.equal(readRevision({ RENDER_GIT_COMMIT: hosted }, record), packaged)
  } finally {
    rmSync(directory, { recursive: true })
  }
})
