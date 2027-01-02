import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { profiles } from "./consumer-profiles.mjs"
import { auditDependencies, dependencyExceptions } from "./release-dependencies.mjs"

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
  const exceptions = dependencyExceptions()
  const workspace = mkdtempSync(join(tmpdir(), "sendify-release-"))
  const filename = `${manifest.name}-${manifest.version}.tgz`
  const archive = join(workspace, filename)
  try {
    const sdkDependencies = auditDependencies(sdk, "sdk")
    const relayDependencies = auditDependencies(resolve(sdk, "../sendify-socket"), "relay")
    npm(["run", "typecheck"])
    npm(["test"])
    npm(["run", "verify:archive", "--", workspace])
    const checksum = sha256(archive)
    npm(["run", "verify:runtime", "--", archive])
    const consumers = []
    for (const args of [["next"], ...Object.keys(profiles).map((profile) => ["react", profile])]) {
      const reportPath = join(workspace, `${args.join("-")}.json`)
      npm(["run", "verify:consumer", "--", ...args], {
        ...process.env,
        SDK_CONSUMER_ARCHIVE: archive,
        SDK_CONSUMER_REPORT: reportPath,
      })
      consumers.push(JSON.parse(readFileSync(reportPath, "utf8")))
    }
    if (sha256(archive) !== checksum) throw new Error("The staged archive changed during verification.")
    if (git("rev-parse", "HEAD") !== revision || git("status", "--porcelain")) {
      throw new Error("The checkout changed during staging.")
    }

    const record = {
      name: manifest.name,
      version: manifest.version,
      revision,
      sha256: checksum,
      dependencies: {
        auditedAt: new Date().toISOString(),
        runtime: { node: process.version, platform: process.platform, architecture: process.arch },
        sdk: sdkDependencies,
        relay: relayDependencies,
        consumers,
        exceptions,
      },
    }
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
  const { GITHUB_ACTIONS, GITHUB_ACTOR, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SERVER_URL, GITHUB_SHA } = process.env
  let publisher
  if (GITHUB_ACTIONS) {
    // npm's provenance names the workflow's commit, so it has to be the one that was staged.
    if (GITHUB_SHA !== record.revision) {
      throw new Error(`This workflow runs at ${GITHUB_SHA}, but the archive was staged from ${record.revision}.`)
    }
    publisher = { github: GITHUB_ACTOR, run: `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}` }
  } else {
    publisher = { npm: execFileSync("npm", ["whoami"], { cwd: sdk, encoding: "utf8" }).trim() }
  }
  npm(["publish", archive, "--access", "public", "--tag", "candidate"])
  writeFileSync(join(directory, "publication.json"), JSON.stringify({
    name: record.name, version: record.version, revision: record.revision, sha256: checksum,
    publishedAt: new Date().toISOString(), publisher,
  }, null, 2) + "\n")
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
