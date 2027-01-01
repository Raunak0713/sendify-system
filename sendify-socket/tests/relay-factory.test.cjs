const assert = require("node:assert/strict")
const { spawnSync } = require("node:child_process")
const { test } = require("node:test")

test("the relay factory imports without startup and two fixtures close without holding the process open", () => {
  const result = spawnSync(process.execPath, [require.resolve("./fixtures/relay-factory.cjs")], {
    encoding: "utf8",
    env: { NODE_ENV: "production" },
    timeout: 5_000,
    killSignal: "SIGKILL",
  })

  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^Both relay fixtures closed$/m)
})
