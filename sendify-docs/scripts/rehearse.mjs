// Rebuilds a published docs release from its tag and repeats its install and first notification.
// Everything runs in a temporary copy, with local stand-ins for the hosted services.
// Usage: node sendify-docs/scripts/rehearse.mjs <docs tag>
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { archiveContents } from "./record.mjs";

const [tag] = process.argv.slice(2);
if (!tag) throw new Error("Usage: node sendify-docs/scripts/rehearse.mjs <docs tag>");
const repository = fileURLToPath(new URL("../..", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trim();
const record = JSON.parse(git("for-each-ref", `refs/tags/${tag}`, "--format=%(contents)") || "null");
if (!record) throw new Error(`There is no tag ${tag} here. Run: git fetch origin --tags`);

const directory = mkdtempSync(join(tmpdir(), "sendify-rehearsal-"));
const copy = join(directory, "repository");
const environment = { ...process.env, CI: "1", NEXT_TELEMETRY_DISABLED: "1" };
const run = (command, ...args) => promisify(execFile)(command, args, { cwd: copy, env: environment, maxBuffer: 64 * 1024 * 1024 });
const startedAt = performance.now();
const step = (text) => console.log(`${Math.round((performance.now() - startedAt) / 1000)} s: ${text}`);
try {
  git("clone", "--quiet", "--no-checkout", repository, copy);
  await run("git", "checkout", "--quiet", "--detach", record.source);
  await Promise.all([
    run("npm", "--prefix", "sendify", "ci", "--legacy-peer-deps"),
    run("npm", "--prefix", "sendify-socket", "ci", "--legacy-peer-deps"),
    run("npm", "--prefix", "sendify-docs", "ci"),
    run("npm", "--prefix", "sendify-docs/fixtures/app", "ci"),
  ]);
  await Promise.all([run("npm", "--prefix", "sendify", "run", "build"), run("npm", "--prefix", "sendify-socket", "run", "build")]);
  await run("npm", "pack", "./sendify", "--ignore-scripts", "--pack-destination", directory);
  const archive = join(directory, `sendify-${record.sdk.version}.tgz`);
  const contents = archiveContents(archive);
  if (contents !== record.sdk.contents) throw new Error(`The rebuilt SDK is ${contents}, but the record has ${record.sdk.contents}`);
  step(`sendify@${record.sdk.version} rebuilt from ${record.source} has the recorded files`);

  await run("npm", "--prefix", "sendify-docs/fixtures/app", "install", "--no-save", "--package-lock=false", archive);
  await run("node", "sendify-docs/scripts/check-docs.mjs");
  step("the guides and their examples passed");
  await run("node", "sendify-docs/scripts/smoke-quickstart.mjs");
  step("the quickstart installed that SDK, sent a notification, and showed it");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
