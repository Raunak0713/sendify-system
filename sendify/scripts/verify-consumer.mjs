import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const profiles = {
  "react18-motion11": { react: "18.0.0", motion: "11.0.0" },
  "react18-motion12": { react: "18.0.0", motion: "12.0.0" },
  "react19-motion11": { react: "19.0.0", motion: "11.18.2" },
  "react19-motion12": { react: "19.0.0", motion: "12.0.0" },
}
const [target, profile] = process.argv.slice(2)
if (
  (target !== "next" && target !== "react") ||
  (profile && (target !== "react" || !Object.hasOwn(profiles, profile)))
) {
  throw new Error(`Usage: npm run verify:consumer -- <next|react> [${Object.keys(profiles).join("|")}]`)
}

const sdk = fileURLToPath(new URL("../", import.meta.url))
const workspace = mkdtempSync(join(tmpdir(), "sendify-consumer-"))
const consumer = join(workspace, "app")
const env = { ...process.env, SDK_CONSUMER_TARGET: target, NEXT_TELEMETRY_DISABLED: "1" }

function npm(args) {
  execFileSync("npm", args, { cwd: consumer, env, stdio: "inherit" })
}

try {
  let archive
  if (process.env.SDK_CONSUMER_ARCHIVE) {
    archive = resolve(process.env.SDK_CONSUMER_ARCHIVE)
  } else {
    execFileSync("npm", ["run", "build"], { cwd: sdk, stdio: "inherit" })
    const [packed] = JSON.parse(execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", workspace], {
      cwd: sdk,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }))
    archive = join(workspace, packed.filename)
  }
  const digest = createHash("sha256").update(readFileSync(archive)).digest("hex")
  console.log(`Verifying ${basename(archive)} (${target}, SHA-256 ${digest})`)

  cpSync(join(sdk, "fixtures", "package-consumer"), consumer, { recursive: true })
  const manifestPath = join(consumer, "package.json")
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  manifest.dependencies.sendify = `file:${archive}`
  if (target === "next") manifest.dependencies.next = "15.5.31"
  else manifest.devDependencies.vite = "7.3.5"
  if (profile) {
    const { react, motion } = profiles[profile]
    manifest.dependencies.react = react
    manifest.dependencies["react-dom"] = react
    manifest.dependencies["framer-motion"] = motion
    if (motion === "12.0.0") {
      // The initial Motion 12 release imports symbols removed by later 12.x motion-dom builds.
      manifest.overrides = { "framer-motion": { "motion-dom": "12.0.0", "motion-utils": "12.0.0" } }
    }
    if (react.startsWith("18.")) {
      manifest.devDependencies["@types/react"] = "18.3.24"
      manifest.devDependencies["@types/react-dom"] = "18.3.7"
    }
    console.log(`Checking ${profile} with React/React DOM ${react} and Framer Motion ${motion}`)
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))

  npm(["install", "--no-package-lock", "--no-audit", "--no-fund", "--strict-peer-deps", "--legacy-peer-deps=false"])
  npm(["run", "typecheck"])
  npm(["run", "verify:resolution"])
  if (target === "react") npm(["run", "verify:bundle-budgets"])
  npm(["run", `build:${target}`])
  if (process.env.CI && !process.env.SDK_CHROMIUM_EXECUTABLE_PATH) {
    npm(["exec", "--", "playwright", "install", "--with-deps", "chromium"])
  }
  npm(["run", "smoke"])
} finally {
  rmSync(workspace, { recursive: true, force: true })
}
