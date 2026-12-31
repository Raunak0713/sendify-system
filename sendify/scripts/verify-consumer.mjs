import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const target = process.argv[2]
if (target !== "next" && target !== "react") {
  throw new Error("Usage: npm run verify:consumer -- <next|react>")
}

const sdk = fileURLToPath(new URL("../", import.meta.url))
const workspace = mkdtempSync(join(tmpdir(), "sendify-consumer-"))
const consumer = join(workspace, "app")
const env = { ...process.env, SDK_CONSUMER_TARGET: target, NEXT_TELEMETRY_DISABLED: "1" }

function npm(args) {
  execFileSync("npm", args, { cwd: consumer, env, stdio: "inherit" })
}

try {
  execFileSync("npm", ["run", "build"], { cwd: sdk, stdio: "inherit" })
  const [packed] = JSON.parse(execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", workspace], {
    cwd: sdk,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }))
  const archive = join(workspace, packed.filename)
  const digest = createHash("sha256").update(readFileSync(archive)).digest("hex")
  console.log(`Verifying ${packed.filename} (${target}, SHA-256 ${digest})`)

  cpSync(join(sdk, "fixtures", "package-consumer"), consumer, { recursive: true })
  const manifestPath = join(consumer, "package.json")
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  manifest.dependencies.sendify = `file:${archive}`
  if (target === "next") manifest.dependencies.next = "15.5.31"
  else manifest.devDependencies.vite = "7.3.5"
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))

  npm(["install", "--no-package-lock", "--no-audit", "--no-fund", "--strict-peer-deps", "--legacy-peer-deps=false"])
  npm(["run", "typecheck"])
  npm(["run", `build:${target}`])
  if (process.env.CI && !process.env.SDK_CHROMIUM_EXECUTABLE_PATH) {
    npm(["exec", "--", "playwright", "install", "--with-deps", "chromium"])
  }
  npm(["run", "smoke"])
} finally {
  rmSync(workspace, { recursive: true, force: true })
}
