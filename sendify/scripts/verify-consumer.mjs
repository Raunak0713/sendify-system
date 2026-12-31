import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const react18 = { react: "18.0.0", reactTypes: "18.3.24", reactDomTypes: "18.3.7" }
const react19 = { react: "19.0.0", reactTypes: "19.0.10", reactDomTypes: "19.0.4" }
const profiles = new Map([
  ["app-router", { ...react19, motion: "12.40.0" }],
  ["react-18-motion-11", { ...react18, motion: "11.0.0" }],
  ["react-18-motion-12", { ...react18, motion: "12.0.0" }],
  ["react-19-motion-11", { ...react19, motion: "11.18.2" }],
  ["react-19-motion-12", { ...react19, motion: "12.0.0" }],
])

const [archiveArgument, profile = "app-router"] = process.argv.slice(2)
const versions = profiles.get(profile)
if (!archiveArgument || !versions) {
  throw new Error(`Usage: verify-consumer.mjs /path/to/sendify.tgz [${[...profiles.keys()].join("|")}]`)
}
const appRouter = profile === "app-router"

const archive = resolve(archiveArgument)
const fixture = fileURLToPath(new URL("../fixtures/packed-consumer", import.meta.url))
const consumer = mkdtempSync(join(tmpdir(), "sendify-consumer-"))

function run(command, args) {
  execFileSync(command, args, {
    cwd: consumer,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      SDK_FIXTURE_PROFILE: profile,
    },
    stdio: "inherit",
  })
}

try {
  cpSync(fixture, consumer, { recursive: true })
  writeFileSync(join(consumer, "package.json"), JSON.stringify({
    name: "sendify-packed-consumer",
    private: true,
    dependencies: {
      sendify: `file:${archive}`,
      react: versions.react,
      "react-dom": versions.react,
      "framer-motion": versions.motion,
      "lucide-react": "0.477.0",
      ...(appRouter ? { next: "15.5.31" } : {}),
    },
    // Motion 12.0.0 was released with these sibling packages. Later releases
    // allowed by its ranges removed imports that the 12.0.0 bundle requires.
    ...(versions.motion === "12.0.0" ? {
      overrides: { "motion-dom": "12.0.0", "motion-utils": "12.0.0" },
    } : {}),
    devDependencies: {
      "@playwright/test": "1.66.1",
      "@types/node": "22.13.8",
      "@types/react": versions.reactTypes,
      "@types/react-dom": versions.reactDomTypes,
      typescript: "5.8.2",
      vite: "7.3.5",
    },
  }, null, 2))

  if (!appRouter) rmSync(join(consumer, "app"), { recursive: true })
  console.log(`verify-consumer: ${profile} with React ${versions.react} and Motion ${versions.motion}`)
  console.log(`verify-consumer: archive sha256=${createHash("sha256").update(readFileSync(archive)).digest("hex")}`)
  run("npm", ["install", "--no-audit", "--no-fund"])
  run("npx", ["--no-install", "tsc", "--noEmit", "--strict", "--module", "node16", "--target", "ES2022", "exports.mts", "exports.cts"])
  run("npx", ["--no-install", "tsc", "--project", "tsconfig.json"])
  run("npx", ["--no-install", "vite", "build"])
  if (appRouter) run("npx", ["--no-install", "next", "build"])

  if (!process.env.SDK_FIXTURE_CHROMIUM) {
    const args = ["--no-install", "playwright", "install", "chromium"]
    if (process.platform === "linux" && process.env.CI) args.push("--with-deps")
    run("npx", args)
  }
  run("npx", ["--no-install", "playwright", "test"])
} finally {
  rmSync(consumer, { recursive: true, force: true })
}
