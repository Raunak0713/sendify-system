// Proves that a clean checkout builds, packs, and installs a usable archive.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const packageRoot = fileURLToPath(new URL("../", import.meta.url))
const [outputDirectory, ...extra] = process.argv.slice(2)
if (extra.length) throw new Error("Usage: npm run verify:archive -- [output-directory]")
const standardEntries = ["package/package.json", "package/README.md", "package/LICENSE"]

function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options }).trim()
}

function assert(condition, message) {
  if (!condition) throw new Error(`verify-archive: ${message}`)
}

function packageTargets(value) {
  if (typeof value === "string") return [value]
  return Object.values(value ?? {}).flatMap(packageTargets)
}

/** Runs a snippet in the fixture consumer so package subpaths resolve through the exports map. */
function runInConsumer(consumer, args) {
  return run(process.execPath, args, { cwd: consumer })
}

// Start from a checkout without a previous build.
rmSync(join(packageRoot, "dist"), { recursive: true, force: true })
assert(!existsSync(join(packageRoot, "dist")), "dist was not removed before packing")

const workspace = mkdtempSync(join(tmpdir(), "sendify-archive-"))
try {
  const archiveName = run("npm", ["pack", "--silent", "--pack-destination", workspace], { cwd: packageRoot })
    .split("\n")
    .pop()
  const archivePath = join(workspace, archiveName)
  assert(existsSync(archivePath), "npm pack produced no archive")
  assert(existsSync(join(packageRoot, "dist", "index.mjs")), "prepack did not build dist")

  const entries = run("tar", ["-tzf", archivePath]).split("\n").filter(Boolean)
  const manifest = JSON.parse(run("tar", ["-xOzf", archivePath, "package/package.json"]))
  // npm refuses a trusted publish when the repository differs from the workflow's own.
  assert(manifest.repository?.url === "git+https://github.com/Raunak0713/sendify-system.git", "the manifest names another repository")
  assert(manifest.repository.directory === "sendify", "the manifest names another source folder")
  assert(manifest.bugs?.url && manifest.homepage, "the manifest has no support or home page link")
  const targets = [
    manifest.main,
    manifest.module,
    manifest.types,
    ...packageTargets(manifest.typesVersions),
    ...packageTargets(manifest.exports),
  ]
  const expectedEntries = new Set(standardEntries)
  for (const target of targets.filter(Boolean)) {
    const path = target.replace(/^\.\//, "")
    assert(path === "package.json" || /^dist\/.+\.(?:m?js|d\.m?ts)$/.test(path), `unexpected package target ${target}`)
    expectedEntries.add(`package/${path}`)
  }
  for (const entry of expectedEntries) {
    assert(entries.includes(entry), `archive is missing ${entry}`)
  }
  for (const entry of entries) {
    assert(expectedEntries.has(entry), `archive contains unexpected ${entry}`)
  }
  assert(entries.length === expectedEntries.size, "archive contains duplicate entries")

  const checksum = createHash("sha256").update(readFileSync(archivePath)).digest("hex")

  // Install the archive into a consumer that has no UI dependency tree yet.
  const consumer = join(workspace, "consumer")
  mkdirSync(join(consumer, "node_modules"), { recursive: true })
  const installed = join(consumer, "node_modules", "sendify")
  mkdirSync(join(workspace, "extracted"), { recursive: true })
  run("tar", ["-xzf", archivePath, "-C", join(workspace, "extracted")])
  cpSync(join(workspace, "extracted", "package"), installed, { recursive: true })

  // The sender resolves in both Node formats without the browser dependency tree.
  runInConsumer(consumer, [
    "--input-type=commonjs",
    "--eval",
    `const { Sendify } = require("sendify/server");
     const sender = new Sendify("fixture-key", "fixture-project");
     if (typeof sender.sendNotifications !== "function") process.exit(1);`,
  ])
  runInConsumer(consumer, [
    "--input-type=module",
    "--eval",
    `import { Sendify } from "sendify/server";
     new Sendify("fixture-key", "fixture-project");`,
  ])
  runInConsumer(consumer, [
    "--conditions=react-server",
    "--input-type=module",
    "--eval",
    `import { Sendify } from "sendify/server";
     new Sendify("fixture-key", "fixture-project");`,
  ])
  // The package root must also select the server-only build under the RSC condition.
  runInConsumer(consumer, [
    "--conditions=react-server",
    "--input-type=commonjs",
    "--eval",
    `const { Sendify } = require("sendify");
     const sender = new Sendify("fixture-key", "fixture-project");
     if (typeof sender.sendNotifications !== "function") process.exit(1);`,
  ])
  runInConsumer(consumer, [
    "--conditions=react-server",
    "--input-type=module",
    "--eval",
    `import { Sendify } from "sendify";
     const sender = new Sendify("fixture-key", "fixture-project");
     if (typeof sender.sendNotifications !== "function") process.exit(1);`,
  ])

  // The browser entries now get the declared peer dependencies.
  for (const entry of readdirSync(join(packageRoot, "node_modules"))) {
    if (entry === "sendify") continue
    try {
      symlinkSync(join(packageRoot, "node_modules", entry), join(consumer, "node_modules", entry), "dir")
    } catch {
      // A file entry or an existing link is fine for resolution.
    }
  }
  const rendered = runInConsumer(consumer, [
    "--input-type=module",
    "--eval",
    `import { createElement } from "react";
     import { renderToString } from "react-dom/server";
     import { NotificationFeed } from "sendify/client";
     const html = renderToString(createElement(NotificationFeed, { userId: "fixture" }));
     if (!html.includes('aria-label="Notifications')) process.exit(1);
     const barrel = await import("sendify");
     if (typeof barrel.Sendify !== "function") process.exit(1);
     process.stdout.write("rendered");`,
  ])
  assert(rendered.endsWith("rendered"), "client entry did not render")

  if (outputDirectory) copyFileSync(archivePath, join(resolve(outputDirectory), archiveName))

  console.log(`verify-archive: ${archiveName} sha256=${checksum}`)
  console.log(`verify-archive: ${entries.length} entries; server and client entries resolved`)
} finally {
  rmSync(workspace, { recursive: true, force: true })
}
