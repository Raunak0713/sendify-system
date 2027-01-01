import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { basename } from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const manifest = require("sendify/package.json")
assert.equal(manifest.name, "sendify")
assert.deepEqual(Object.keys(manifest.exports).sort(), [".", "./client", "./package.json", "./server"])
const entries = [
  ["sendify", "index", ["NotificationFeed", "Sendify", "SendifySendError"]],
  ["sendify/server", "server", ["Sendify", "SendifySendError"]],
  ["sendify/client", "client", ["NotificationFeed"]],
]

for (const [specifier, filename, expected] of entries) {
  assert.equal(basename(fileURLToPath(import.meta.resolve(specifier))), `${filename}.mjs`)
  assert.equal(basename(require.resolve(specifier)), `${filename}.js`)
  const esModule = await import(specifier)
  const commonJs = require(specifier)
  for (const entry of [esModule, commonJs]) {
    assert.deepEqual(Object.keys(entry).sort(), expected, specifier)
    for (const symbol of expected) assert.equal(typeof entry[symbol], "function", `${specifier}: ${symbol}`)
  }
}
