// Starts a packaged relay from its archive, without the repository's dependencies.
// Usage: node scripts/verify-release.cjs <archive>
const assert = require("node:assert/strict")
const { execFileSync } = require("node:child_process")
const { createHash } = require("node:crypto")
const { mkdtempSync, readFileSync, rmSync } = require("node:fs")
const { tmpdir } = require("node:os")
const { join, resolve } = require("node:path")
const contract = require("../tests/fixtures/contract.json")
const { startCompiledRelay, startConvexStub } = require("../tests/fixtures/compiled-relay.cjs")

async function verify(archive) {
  const [digest] = readFileSync(`${archive}.sha256`, "utf8").split(" ")
  assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"), digest, "The archive doesn't match its checksum")

  const directory = mkdtempSync(join(tmpdir(), "sendify-relay-release-"))
  const convex = await startConvexStub()
  let relay
  try {
    execFileSync("tar", ["-xzf", archive, "-C", directory])
    const release = JSON.parse(readFileSync(join(directory, "release.json"), "utf8"))
    relay = await startCompiledRelay(convex.origin, [], join(directory, "dist/server.js"))
    assert.equal((await fetch(`${relay.origin}/readyz`)).status, 200)
    assert.deepEqual(await (await fetch(`${relay.origin}/livez`)).json(), {
      status: "live", version: release.version, revision: release.revision,
    })
    const response = await relay.publish(contract.publications["1"])
    assert.equal(response.status, 200)
    assert.equal((await response.json()).notificationId, contract.accepted.notificationId)
    relay.process.kill("SIGTERM")
    assert.deepEqual(await relay.exited, { code: 0, signal: null })
    console.log(`Relay ${release.version} from ${release.revision} starts, publishes, and stops.`)
  } finally {
    relay?.process.kill("SIGKILL")
    await convex.close()
    rmSync(directory, { recursive: true, force: true })
  }
}

const [archive] = process.argv.slice(2)
if (!archive) throw new Error("Usage: node scripts/verify-release.cjs <archive>")
verify(resolve(archive)).catch((error) => {
  console.error(error)
  process.exitCode = 1
})
