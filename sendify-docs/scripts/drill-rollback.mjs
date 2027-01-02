// The drill in RUNBOOK.md: publishes a harmless change to an isolated site, rolls it back, and times both.
// A temporary repository stands in for GitHub, and the pinned preview stands in for the public site.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { docs } from "./docs.mjs";
import { startPreview } from "./preview.mjs";
import { liveBranch, publish, rollBack } from "./publish.mjs";

const directory = mkdtempSync(join(tmpdir(), "sendify-docs-drill-"));
const clone = join(directory, "clone");
const site = join(directory, "site");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const record = (source) => ({ source, checkedAt: new Date().toISOString(), sdk: { version: "drill", integrity: "sha512-drill" } });
// Runs the check from the runbook, in the drill's own clone with the last good guides.
const matchesLastGood = (origin, ...without) =>
  promisify(execFile)(process.execPath, [join(clone, "sendify-docs/scripts/check-live.mjs"), origin, ...without]).then(() => true, () => false);

async function timed(change, done) {
  const startedAt = performance.now();
  const result = change();
  git(site, "pull", "--quiet", "--ff-only");
  while (!(await done())) {
    assert.ok(performance.now() - startedAt < 60_000, "The site did not change within a minute");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { result, seconds: ((performance.now() - startedAt) / 1000).toFixed(1) };
}

let preview;
try {
  assert.equal(git(docs, "-C", "..", "status", "--porcelain", "--untracked-files=no"), "", "Commit or discard your changes first");
  git(directory, "init", "--quiet", "--bare", "origin.git");
  git(directory, "clone", "--quiet", "--no-tags", join(docs, ".."), "clone");
  git(clone, "remote", "set-url", "origin", join(directory, "origin.git"));
  for (const [name, value] of [["user.name", "Drill"], ["user.email", "drill@example.test"], ["commit.gpgsign", "false"]]) git(clone, "config", name, value);

  const good = publish(clone, record(git(clone, "rev-parse", "HEAD")));
  git(directory, "clone", "--quiet", "--branch", liveBranch, "origin.git", "site");
  preview = await startPreview(join(site, "sendify-docs"));
  assert.ok(await matchesLastGood(preview.origin), "The site doesn't serve the last good guides");

  const page = join(clone, "sendify-docs/theme.mdx");
  const marker = `Rollback drill ${Date.now()}`;
  writeFileSync(page, `${readFileSync(page, "utf8")}\n${marker}\n`);
  git(clone, "commit", "--quiet", "--all", "--message", "Harmless change");
  const shown = async () => (await (await fetch(`${preview.origin}/theme.md`)).text()).includes(marker);

  const published = await timed(() => publish(clone, record(git(clone, "rev-parse", "HEAD"))), shown);
  const bad = git(clone, "rev-parse", "HEAD");
  git(clone, "revert", "--no-edit", bad);
  assert.equal(await matchesLastGood(preview.origin, "--without", bad), false, "The check didn't notice the change");
  const restored = await timed(() => rollBack(clone, good.tag), () => matchesLastGood(preview.origin, "--without", bad));
  assert.equal(await shown(), false);
  console.log(`Published ${published.result.revision.slice(0, 7)} in ${published.seconds} s. ` +
    `Rolled back to ${good.source.slice(0, 7)} as ${restored.result.revision.slice(0, 7)} in ${restored.seconds} s.`);
} finally {
  await preview?.stop();
  rmSync(directory, { recursive: true, force: true });
}
