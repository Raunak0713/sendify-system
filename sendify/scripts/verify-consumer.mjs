import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const [archiveArgument] = process.argv.slice(2)
if (!archiveArgument) throw new Error("Usage: verify-consumer.mjs /path/to/sendify.tgz")

const archive = resolve(archiveArgument)
const fixture = fileURLToPath(new URL("../fixtures/packed-consumer", import.meta.url))
const consumer = mkdtempSync(join(tmpdir(), "sendify-consumer-"))

function run(command, args, options = {}) {
  execFileSync(command, args, {
    cwd: consumer,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: "inherit",
    ...options,
  })
}

try {
  cpSync(fixture, consumer, { recursive: true })
  writeFileSync(join(consumer, "package.json"), JSON.stringify({
    name: "sendify-packed-consumer",
    private: true,
    dependencies: {
      sendify: `file:${archive}`,
      react: "19.0.0",
      "react-dom": "19.0.0",
      "framer-motion": "12.40.0",
      "lucide-react": "0.477.0",
      next: "15.5.31",
    },
    devDependencies: {
      "@playwright/test": "1.66.1",
      "@types/node": "22.13.8",
      "@types/react": "19.0.10",
      "@types/react-dom": "19.0.4",
      typescript: "5.8.2",
      vite: "7.3.5",
    },
  }, null, 2))

  console.log(`verify-consumer: archive sha256=${createHash("sha256").update(readFileSync(archive)).digest("hex")}`)
  run("npm", ["install", "--no-audit", "--no-fund"])
  run("npx", ["--no-install", "tsc", "--noEmit", "--strict", "--module", "node16", "--target", "ES2022", "exports.mts", "exports.cts"])
  run("npx", ["--no-install", "tsc", "--project", "tsconfig.json"])
  run("npx", ["--no-install", "vite", "build"])
  run("npx", ["--no-install", "next", "build"])

  if (!process.env.SDK_FIXTURE_CHROMIUM) {
    run("npx", ["--no-install", "playwright", "install", "chromium"])
  }
  run("npx", ["--no-install", "playwright", "test"])
} finally {
  rmSync(consumer, { recursive: true, force: true })
}
