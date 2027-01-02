// Writes the record of what a set of guides was checked with.
// Run it after the other checks, from the same checkout and with the same installed SDK.
// Usage: node sendify-docs/scripts/record.mjs <SDK archive> <record file>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { app, docs } from "./docs.mjs";

/** A digest of a package's files. Unlike an archive's, it doesn't depend on the compressor. */
export function contentsDigest(directory) {
  const hash = createHash("sha256");
  const files = readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .filter((file) => !file.startsWith("node_modules"))
    .sort();
  for (const file of files) hash.update(`${file}\0`).update(createHash("sha256").update(readFileSync(join(directory, file))).digest());
  return `sha256-${hash.digest("hex")}`;
}

export function archiveContents(archive) {
  const directory = mkdtempSync(join(tmpdir(), "sendify-archive-"));
  try {
    execFileSync("tar", ["-xzf", resolve(archive), "-C", directory]);
    return contentsDigest(join(directory, "package"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function npmState(version, integrity) {
  const response = await fetch(`https://registry.npmjs.org/sendify/${version}`, { signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return "not published";
  if (!response.ok) throw new Error(`The npm registry returned ${response.status}`);
  return (await response.json()).dist.integrity === integrity ? "published" : "another build has this version";
}

async function createRecord(archive) {
  const git = (...args) => execFileSync("git", args, { cwd: join(docs, ".."), encoding: "utf8" }).trim();
  const changed = git("status", "--porcelain", "--untracked-files=no");
  if (changed) throw new Error(`The checkout has changes that the record can't name:\n${changed}`);

  const { version } = JSON.parse(readFileSync(join(app, "node_modules/sendify/package.json"), "utf8"));
  const contents = archiveContents(archive);
  if (contents !== contentsDigest(join(app, "node_modules/sendify"))) {
    throw new Error("The examples were checked with a different SDK than this archive");
  }
  const integrity = `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}`;
  const npm = await npmState(version, integrity);
  // Once the notes drop "built from this repository", readers install the SDK from npm.
  const [, newest] = /^\| (\d+\.\d+\.\d+[^|]*) \|/m.exec(readFileSync(join(docs, "release-notes.mdx"), "utf8")) ?? [];
  if (newest === version && npm !== "published") {
    throw new Error(`The guides say that sendify@${version} is on npm, but for this archive the answer is: ${npm}. Publish the SDK first`);
  }
  const { PUBLICATION_SCHEMA_VERSION } = createRequire(import.meta.url)("../../sendify-socket/dist/publication.js");
  return {
    // The guides, examples, SDK, API, and relay share one repository, so one commit names them all.
    source: git("rev-parse", "HEAD"),
    checkedAt: new Date().toISOString(),
    node: process.version,
    sdk: { version, integrity, contents, npm },
    relay: { publicationSchema: PUBLICATION_SCHEMA_VERSION },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [archive, output] = process.argv.slice(2);
  if (!archive || !output) throw new Error("Usage: node sendify-docs/scripts/record.mjs <SDK archive> <record file>");
  const record = await createRecord(archive);
  writeFileSync(output, `${JSON.stringify(record, null, 2)}\n`);
  console.log(JSON.stringify(record, null, 2));
}
