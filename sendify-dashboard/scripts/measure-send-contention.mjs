// Measures how sends from two projects of one owner compete for the shared owner record.
// It starts a throwaway Convex backend on this computer, so it can't reach a real deployment.
//
//   node scripts/measure-send-contention.mjs <path to convex-local-backend>
/* eslint-disable no-console */
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { ConvexHttpClient } from "convex/browser"
import { anyApi as api } from "convex/server"

const rounds = 8
// Each project key may send 20 times a minute, so this is the most that one round can use.
const sendsPerProject = 20
const freeNotifications = 500

const binary = process.argv[2]
if (!binary) throw new Error("Pass the path to convex-local-backend")
const dashboard = fileURLToPath(new URL("../", import.meta.url))
const storage = mkdtempSync(join(tmpdir(), "sendify-contention-"))
const url = "http://127.0.0.1:3310"
const instance = ["--instance-name", "contention-fixture", "--instance-secret", randomBytes(32).toString("hex")]
const adminKey = execFileSync(binary, ["keygen", "admin-key", ...instance], { encoding: "utf8" }).trim().split("\n").at(-1)

const backend = spawn(binary, [
  ...instance, "--interface", "127.0.0.1", "--port", "3310", "--site-proxy-port", "3311",
  "--local-storage", join(storage, "files"), "--disable-beacon", "true", join(storage, "data.sqlite3"),
], { cwd: storage, stdio: ["ignore", "ignore", "pipe"] })
let backendLog = ""
backend.stderr.setEncoding("utf8").on("data", (chunk) => { backendLog = (backendLog + chunk).slice(-4_000) })
const closed = once(backend, "close")

const executions = []
let polling = true
async function collectExecutions() {
  for (let cursor = 0; polling;) {
    try {
      const response = await fetch(`${url}/api/stream_function_logs?cursor=${cursor}`, {
        headers: { Authorization: `Convex ${adminKey}` }, signal: AbortSignal.timeout(5_000),
      })
      const { entries, newCursor } = await response.json()
      cursor = newCursor
      executions.push(...entries.filter(({ kind, identifier }) =>
        kind === "Completion" && /notification(?:\.js)?:createNotifications$/.test(identifier)))
    } catch (error) {
      if (polling && error.name !== "TimeoutError") throw error
    }
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const as = (subject) => {
  const client = new ConvexHttpClient(url, { logger: false })
  client.setAdminAuth(adminKey, { subject, issuer: "https://clerk.fixture.invalid" })
  return client
}

let owners = 0
async function createOwner(projects) {
  const client = as(`fixture-owner-${++owners}`)
  await client.mutation(api.owner.createOwner, { name: "Fixture", email: "fixture@example.test", profileImg: "" })
  const lanes = []
  for (let index = 0; index < projects; index++) {
    const { projectId } = await client.mutation(api.project.createProject, { name: `Project ${index + 1}` })
    const { apiKey } = await client.action(api.project.issueSendKey, { projectId, expectedVersion: 0 })
    lanes.push({ projectId, apiKey })
  }
  return { client, lanes }
}

/** Sends 20 times from every lane. `together` starts them all at once, rather than one at a time in each lane. */
async function send(lanes, { recipients, together }) {
  const userIds = Array.from({ length: recipients }, (_, index) => `fixture-recipient-${index}`)
  const results = []
  async function sendOnce({ projectId, apiKey }, index) {
    const client = new ConvexHttpClient(url, { logger: false })
    const startedAt = performance.now()
    const outcome = await client.action(api.notification.sendNotifications, {
      projectId, apiKey, userIds, content: `Fixture notification ${index}`, idempotencyKey: `send-${index}`,
    }).then((result) => result.error ?? "accepted", (error) => `failed: ${error.message.slice(0, 200)}`)
    results.push({ outcome, ms: performance.now() - startedAt })
  }
  await Promise.all(lanes.map(async (lane) => {
    const sends = Array.from({ length: sendsPerProject }, (_, index) => () => sendOnce(lane, index))
    if (together) await Promise.all(sends.map((start) => start()))
    else for (const start of sends) await start()
  }))
  return results
}

const count = (results, outcome) => results.filter((result) => result.outcome === outcome).length
const charged = async (owner) => (await owner.client.query(api.owner.checkExisting, {})).notificationSent

async function storedRecipients(owner) {
  let total = 0
  for (const { projectId } of owner.lanes) {
    for (let cursor = null, done = false; !done;) {
      const { page, continueCursor, isDone } = await owner.client.query(api.notification.getNotificationPageByProject, {
        projectId, paginationOpts: { cursor, numItems: 25 },
      })
      total += page.reduce((sum, { acceptedRecipientCount }) => sum + acceptedRecipientCount, 0)
      cursor = continueCursor
      done = isDone
    }
  }
  return total
}

const percentile = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)]

try {
  for (const deadline = Date.now() + 30_000; ;) {
    if (await fetch(`${url}/version`).then(({ ok }) => ok, () => false)) break
    if (Date.now() > deadline || backend.exitCode !== null) throw new Error("The backend did not start")
    await pause(200)
  }
  const convex = (...args) => execFileSync(process.execPath, [
    join(dashboard, "node_modules/convex/bin/main.js"), ...args, "--admin-key", adminKey, "--url", url,
  ], { cwd: dashboard, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] })
  convex("env", "set", "CLERK_JWT_ISSUER_DOMAIN", "https://clerk.fixture.invalid")
  convex("deploy", "--typecheck", "disable", "--codegen", "disable")
  const poller = collectExecutions()

  // Near the cap: 40 sends to 13 recipients ask for 520 of the 500 notifications that the owner has.
  const recipients = 13
  for (const together of [false, true]) {
    const owner = await createOwner(2)
    const results = await send(owner.lanes, { recipients, together })
    const accepted = count(results, "accepted")
    assert.equal(accepted + count(results, "SEND_LIMIT"), results.length, JSON.stringify(results))
    assert.equal(accepted, Math.floor(freeNotifications / recipients))
    assert.equal(await charged(owner), accepted * recipients)
    assert.equal(await storedRecipients(owner), accepted * recipients)
  }
  console.log("Near the owner's cap, two projects sent exactly what the cap allows, and every charge has a stored notification.\n")

  const conditions = new Map()
  for (let round = 0; round < rounds; round++) {
    const order = round % 2 === 0 ? ["shared", "control"] : ["control", "shared"]
    for (const together of [false, true]) {
      for (const kind of order) {
        const fixtures = kind === "shared" ? [await createOwner(2)] : [await createOwner(1), await createOwner(1)]
        await pause(300)
        const from = Date.now() / 1_000
        const results = await send(fixtures.flatMap(({ lanes }) => lanes), { recipients: 1, together })
        const to = Date.now() / 1_000
        await pause(300)
        const name = `${together ? "All at once" : "One at a time per project"} | ${kind === "shared" ? "One owner" : "Two owners (control)"}`
        const condition = conditions.get(name) ?? { results: [], windows: [] }
        condition.results.push(...results)
        condition.windows.push([from, to])
        conditions.set(name, condition)
        for (const fixture of fixtures) assert.equal(await charged(fixture), await storedRecipients(fixture))
      }
    }
  }
  await pause(1_000)
  polling = false
  await poller

  console.log("| Pattern | Projects share | Sends | Accepted | Failed | Retries after a conflict | Median | 95th | Slowest |")
  console.log("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
  const failures = new Set()
  for (const [name, { results, windows }] of [...conditions].sort(([a], [b]) => a.localeCompare(b))) {
    const sorted = results.map(({ ms }) => ms).sort((a, b) => a - b)
    const conflicts = executions.filter(({ occInfo, executionTimestamp }) => occInfo &&
      windows.some(([from, to]) => executionTimestamp >= from - 0.1 && executionTimestamp <= to + 0.1))
    const tables = Object.entries(Object.groupBy(conflicts, ({ occInfo }) => occInfo.tableName ?? "unknown"))
      .map(([table, { length }]) => `${table} ${length}`).join(", ")
    results.filter(({ outcome }) => outcome !== "accepted").forEach(({ outcome }) => failures.add(outcome))
    console.log(`| ${name} | ${results.length} | ${count(results, "accepted")} | ${results.length - count(results, "accepted")} | ${conflicts.length}${tables ? ` (${tables})` : ""} | ${[0.5, 0.95, 1].map((share) => `${percentile(sorted, share).toFixed(0)} ms`).join(" | ")} |`)
  }
  if (executions.length === 0) throw new Error("The backend reported no send executions, so conflicts were not measured")
  if (failures.size > 0) console.log(`\nFailures:\n${[...failures].map((failure) => `- ${failure}`).join("\n")}`)
} catch (error) {
  console.error(backendLog)
  throw error
} finally {
  polling = false
  backend.kill()
  await closed
  rmSync(storage, { recursive: true, force: true })
}
