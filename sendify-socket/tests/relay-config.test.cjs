const assert = require("node:assert/strict")
const { spawnSync } = require("node:child_process")
const { join } = require("node:path")
const test = require("node:test")
const { readRelayConfig } = require("../dist/config")

const production = {
  NODE_ENV: "production",
  CONVEX_URL: "https://backend.example.test/",
  SOCKET_PUBLISHER_TOKEN: "synthetic-relay-publisher-token",
  FRONTEND_URL: "https://app.example.test, https://preview.example.test:8443",
  PORT: "8080",
}

test("requires explicit, exact production configuration", () => {
  assert.deepEqual(readRelayConfig(production), {
    convexUrl: "https://backend.example.test",
    redisUrl: undefined,
    publisherToken: production.SOCKET_PUBLISHER_TOKEN,
    frontendOrigin: production.FRONTEND_URL,
    requireBrowserOrigin: true,
    port: 8080,
    host: undefined,
  })

  for (const name of Object.keys(production)) {
    assert.throws(() => readRelayConfig({ ...production, [name]: undefined }), new RegExp(name))
  }

  const badValues = [
    ["NODE_ENV", "prod"],
    ["CONVEX_URL", "http://backend.example.test"],
    ["CONVEX_URL", "https://backend.example.test/path"],
    ["CONVEX_URL", "https://*.example.test"],
    ["SOCKET_PUBLISHER_TOKEN", "synthetic token"],
    ["FRONTEND_URL", "*"],
    ["FRONTEND_URL", "https://*.example.test"],
    ["REDIS_URL", "https://cache.example.test"],
    ["REDIS_URL", "cache.example.test:6379"],
    ["PORT", "0"],
    ["PORT", "65536"],
    ["PORT", "010.5"],
  ]
  for (const [name, value] of badValues) {
    assert.throws(() => readRelayConfig({ ...production, [name]: value }), new RegExp(name))
  }
})

test("gives local fixtures loopback defaults and permits ephemeral ports", () => {
  const config = readRelayConfig({
    NODE_ENV: "test", SOCKET_PUBLISHER_TOKEN: "local-fixture", PORT: "0",
  })
  assert.equal(config.convexUrl, "http://127.0.0.1:3210")
  assert.equal(config.frontendOrigin, "http://localhost:3000")
  assert.equal(config.host, "127.0.0.1")
  assert.equal(config.port, 0)
})

test("invalid production configuration exits before the executable listens", () => {
  const child = spawnSync(process.execPath, [join(__dirname, "../dist/server.js")], {
    cwd: __dirname,
    env: { ...production, FRONTEND_URL: "https://*.private-marker.example.test" },
    encoding: "utf8",
    timeout: 5000,
  })
  assert.ifError(child.error)
  assert.equal(child.status, 1)
  assert.match(child.stderr, /FRONTEND_URL/)
  assert.doesNotMatch(child.stderr, /private-marker|synthetic-relay-publisher-token/)
  assert.equal(child.stdout, "")
})
