// Builds the relay release for the current commit from its lockfile.
// Usage: node scripts/package-release.mjs <output directory>
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const [destination] = process.argv.slice(2)
if (!destination) throw new Error("Usage: node scripts/package-release.mjs <output directory>")
const output = resolve(destination)
// Start at the repository root, because a checkout can hold an older repository inside this folder.
const repository = fileURLToPath(new URL("../../", import.meta.url))
const sha256 = (data) => createHash("sha256").update(data).digest("hex")
const git = (...args) => execFileSync("git", args, { cwd: repository, maxBuffer: 64 * 1024 * 1024 })

const workspace = mkdtempSync(join(tmpdir(), "sendify-relay-"))
try {
  // Package the commit, so uncommitted edits and local settings can't enter a release.
  const revision = git("rev-parse", "HEAD").toString().trim()
  const stage = join(workspace, "relay")
  mkdirSync(stage)
  execFileSync("tar", ["-xf", "-", "-C", stage], { input: git("archive", `${revision}:sendify-socket`) })

  const runtime = readFileSync(join(stage, ".node-version"), "utf8").trim()
  if (process.versions.node.split(".")[0] !== runtime.split(".")[0]) {
    throw new Error(`Package the relay with Node.js ${runtime.split(".")[0]}. This is ${process.version}.`)
  }
  const npm = (...args) => execFileSync("npm", args, { cwd: stage, stdio: ["ignore", "ignore", "inherit"] })
  npm("ci", "--legacy-peer-deps", "--no-audit", "--no-fund")
  npm("run", "build")
  npm("prune", "--omit=dev", "--legacy-peer-deps", "--no-audit", "--no-fund")

  const { version } = JSON.parse(readFileSync(join(stage, "package.json"), "utf8"))
  const record = { version, revision, runtime: process.version, lockDigest: sha256(readFileSync(join(stage, "package-lock.json"))) }
  writeFileSync(join(stage, "release.json"), JSON.stringify(record, null, 2) + "\n")

  mkdirSync(output, { recursive: true })
  const name = `sendify-relay-${revision.slice(0, 12)}.tar.gz`
  const archive = join(output, name)
  execFileSync("tar", ["-czf", archive, "-C", stage, "dist", "node_modules", "package.json", "package-lock.json", ".node-version", "release.json"], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  })
  const digest = sha256(readFileSync(archive))
  writeFileSync(`${archive}.sha256`, `${digest}  ${name}\n`)
  console.log(`Packaged relay ${version} from ${revision}.\n${archive}\nSHA-256 ${digest}`)
} finally {
  rmSync(workspace, { recursive: true, force: true })
}
