import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { auditDependencies } from "./release-dependencies.mjs"

const dashboard = fileURLToPath(new URL("../../sendify-dashboard/", import.meta.url))
const relay = fileURLToPath(new URL("../../sendify-socket/", import.meta.url))

function verifyRelay(consumer, browser) {
  const require = createRequire(join(consumer, "package.json"))
  const sdkRequire = createRequire(require.resolve("sendify/package.json"))
  const chromium = process.env.SDK_CHROMIUM_EXECUTABLE_PATH || require("playwright").chromium.executablePath()
  const { version: clientVersion } = sdkRequire("socket.io-client/package.json")
  const { version: relayVersion } = JSON.parse(readFileSync(join(relay, "node_modules/socket.io/package.json"), "utf8"))

  execFileSync("npm", ["test", "--", "tests/recipient-sdk.browser.test.ts"], {
    cwd: dashboard,
    env: { ...process.env, SENDIFY_TEST_CHROME: chromium, SENDIFY_RECIPIENT_TEST_CONSUMER: consumer },
    stdio: "inherit",
  })
  return { clientVersion, relayVersion, browser, fixture: "tests/recipient-sdk.browser.test.ts" }
}

export function recordConsumer({ consumer, target, profile }) {
  const output = process.env.SDK_CONSUMER_REPORT
  const browser = JSON.parse(readFileSync(`${output}.browser.json`, "utf8"))
  if (browser.name !== "chromium" || !browser.version) throw new Error("Missing Chromium test evidence.")
  const scope = profile ?? target
  const dependencies = auditDependencies(consumer, scope)
  const record = { target, profile, browser, dependencies }
  if (target === "next") record.relay = verifyRelay(consumer, browser)
  writeFileSync(output, JSON.stringify(record, null, 2) + "\n")
}
