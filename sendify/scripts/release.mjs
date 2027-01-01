import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const sdk = fileURLToPath(new URL("../", import.meta.url))
const manifest = JSON.parse(readFileSync(join(sdk, "package.json"), "utf8"))
const recordName = "release.json"

function git(...args) {
  return execFileSync("git", args, { cwd: sdk, encoding: "utf8" }).trim()
}

function npm(args, env = process.env) {
  execFileSync("npm", args, { cwd: sdk, env, stdio: "inherit" })
}

function sha256(archive) {
  return createHash("sha256").update(readFileSync(archive)).digest("hex")
}

function stage(directory) {
  if (git("status", "--porcelain")) throw new Error("Stage the SDK from a clean checkout.")

  const revision = git("rev-parse", "HEAD")
  const workspace = mkdtempSync(join(tmpdir(), "sendify-release-"))
  const filename = `${manifest.name}-${manifest.version}.tgz`
  const archive = join(workspace, filename)
  try {
    npm(["run", "typecheck"])
    npm(["test"])
    npm(["run", "verify:archive", "--", workspace])
    const checksum = sha256(archive)
    const consumers = [
      ["next"],
      ["react", "react18-motion11"],
      ["react", "react18-motion12"],
      ["react", "react19-motion11"],
      ["react", "react19-motion12"],
    ]
    for (const args of consumers) {
      npm(["run", "verify:consumer", "--", ...args], { ...process.env, SDK_CONSUMER_ARCHIVE: archive })
    }
    if (sha256(archive) !== checksum) throw new Error("The staged archive changed during verification.")
    if (git("rev-parse", "HEAD") !== revision || git("status", "--porcelain")) {
      throw new Error("The checkout changed during staging.")
    }

    const record = { name: manifest.name, version: manifest.version, revision, sha256: checksum }
    mkdirSync(directory)
    copyFileSync(archive, join(directory, filename))
    writeFileSync(join(directory, recordName), JSON.stringify(record, null, 2) + "\n")
    console.log(`Staged ${filename} from ${revision} with SHA-256 ${checksum} in ${directory}.`)
  } finally {
    rmSync(workspace, { recursive: true, force: true })
  }
}

function readCandidate(directory, checksum) {
  if (!/^[a-f0-9]{64}$/.test(checksum)) throw new Error("Supply the reviewed SHA-256 from staging.")
  const record = JSON.parse(readFileSync(join(directory, recordName), "utf8"))
  if (
    record.name !== manifest.name ||
    !/^\d+\.\d+\.\d+$/.test(record.version) ||
    !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(record.revision)
  ) {
    throw new Error("The release record must identify a stable Sendify version and its source revision.")
  }
  const archive = join(directory, `${record.name}-${record.version}.tgz`)
  if (record.sha256 !== checksum || sha256(archive) !== checksum) {
    throw new Error("The archive does not match the reviewed SHA-256.")
  }
  return { archive, record }
}

function publish(directory, checksum) {
  const { archive, record } = readCandidate(directory, checksum)
  npm(["publish", archive, "--access", "public", "--tag", "candidate"])
  console.log(`Published candidate ${record.name}@${record.version} from ${record.revision} with SHA-256 ${checksum}.`)
}

function promote(directory, checksum) {
  const { archive, record } = readCandidate(directory, checksum)
  const integrity = `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}`
  const metadata = JSON.parse(execFileSync("npm", [
    "view", `${record.name}@candidate`, "version", "dist.integrity", "--json", "--prefer-online",
  ], { cwd: sdk, encoding: "utf8" }))
  if (metadata?.version !== record.version || metadata["dist.integrity"] !== integrity) {
    throw new Error("The registry candidate does not match the reviewed version and archive.")
  }

  npm(["dist-tag", "add", `${record.name}@${record.version}`, "latest"])
  console.log(`Promoted ${record.name}@${record.version} from ${record.revision} with SHA-256 ${checksum}.`)
}

const [command, path, checksum, ...extra] = process.argv.slice(2)
if (command === "reject-directory-publish") {
  throw new Error("Stage a fresh archive with npm run release:stage and publish it with npm run release:publish.")
}
if (!extra.length && path && command === "stage" && !checksum) {
  stage(resolve(path))
} else if (!extra.length && path && command === "publish" && checksum) {
  publish(resolve(path), checksum)
} else if (!extra.length && path && command === "promote" && checksum) {
  promote(resolve(path), checksum)
} else {
  throw new Error("Usage: release:stage -- <new-directory> or release:<publish|promote> -- <stage-directory> <reviewed-sha256>")
}
