// Starts `npm run dev` in a copy without dist and checks that it writes what a release packs,
// then that a change to an entry reaches every format of that entry.
import { spawn } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, appendFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"

const sdk = fileURLToPath(new URL("../", import.meta.url))
const workspace = mkdtempSync(join(realpathSync(tmpdir()), "sendify-watch-"))
const dist = join(workspace, "dist")
const manifest = JSON.parse(readFileSync(join(sdk, "package.json"), "utf8"))
const targets = [...new Set(JSON.stringify(manifest.exports).match(/dist\/[^"]+/g))].sort()

async function until(description, condition) {
  const deadline = Date.now() + 30_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Watch mode didn't produce ${description}\n${output}`)
    if (watcher.exitCode !== null) throw new Error(`Watch mode stopped\n${output}`)
    await delay(100)
  }
}

for (const name of ["src", "package.json", "tsconfig.json", "tsup.config.ts"]) {
  cpSync(join(sdk, name), join(workspace, name), { recursive: true })
}
symlinkSync(join(sdk, "node_modules"), join(workspace, "node_modules"), "dir")

let output = ""
const watcher = spawn("npm", ["run", "dev"], { cwd: workspace, detached: true, stdio: ["ignore", "pipe", "pipe"] })
for (const stream of [watcher.stdout, watcher.stderr]) stream.on("data", (chunk) => { output += chunk })

try {
  await until("every release file", () => targets.every((target) => existsSync(join(workspace, target))))
  const files = readdirSync(dist, { recursive: true }).map((file) => `dist/${file}`).sort()
  if (files.join() !== targets.join()) throw new Error(`Watch mode wrote ${files}, but a release packs ${targets}`)

  await until("a ready watcher for each entry", () => output.split("Watching for changes").length > 3)
  // The file watcher can miss an edit made while it is still listing the folder.
  await delay(1_000)
  appendFileSync(join(workspace, "src/server.ts"), "\nexport const watchProbe = 1\n")
  const changed = targets.filter((target) => /^dist\/server\./.test(target))
  await until("the changed entry", () => changed.every((target) => {
    const path = join(workspace, target)
    return existsSync(path) && readFileSync(path, "utf8").includes("watchProbe")
  }))
  console.log(`Watch mode wrote the ${targets.length} release files from a clean copy and updated ${changed.join(", ")}.`)
} finally {
  // npm starts tsup as a child, so stop the whole group.
  try {
    process.kill(-watcher.pid, "SIGTERM")
  } catch {
    // It already stopped.
  }
  rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
