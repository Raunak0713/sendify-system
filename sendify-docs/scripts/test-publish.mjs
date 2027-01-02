// Runs the publishing steps against a temporary repository.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { liveBranch, openRepository, publish, rollBack } from "./publish.mjs";

const record = (source) => ({
  source, checkedAt: "2027-01-02T03:04:05.000Z", sdk: { version: "1.0.0", integrity: "sha512-fixture", contents: "sha256-fixture", npm: "published" },
});

function createRepository(t) {
  const directory = mkdtempSync(join(tmpdir(), "sendify-publish-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const clone = join(directory, "clone");
  const run = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  run(directory, "init", "--quiet", "--bare", "origin.git");
  run(directory, "clone", "--quiet", "origin.git", "clone");
  for (const [name, value] of [["user.name", "Fixture"], ["user.email", "fixture@example.test"], ["commit.gpgsign", "false"]]) run(clone, "config", name, value);
  run(clone, "checkout", "--quiet", "-B", "main");
  mkdirSync(join(clone, "sendify-docs"));
  return {
    clone,
    commit(file, text) {
      writeFileSync(join(clone, file), text);
      run(clone, "add", "--all");
      run(clone, "commit", "--quiet", "--message", `Change ${file}`);
      return run(clone, "rev-parse", "HEAD");
    },
    files: () => run(join(directory, "origin.git"), "ls-tree", "-r", "--name-only", liveBranch),
    records: () => run(join(directory, "origin.git"), "for-each-ref", "refs/tags", "--format=%(contents)%00").split("\0")
      .filter((text) => text.trim()).map((text) => JSON.parse(text)),
    guide: () => run(join(directory, "origin.git"), "show", `${liveBranch}:sendify-docs/guide.mdx`),
  };
}

test("each checked commit that changes the guides is published once, and never replaced by an older one", (t) => {
  const { clone, commit, files, guide, records } = createRepository(t);
  const first = commit("sendify-docs/guide.mdx", "first");
  assert.equal(publish(clone, record(first)).published, true);
  assert.equal(guide(), "first");

  const code = commit("server.ts", "code only");
  assert.deepEqual(publish(clone, record(code)), { published: false, reason: "The guides didn't change" });
  const second = commit("sendify-docs/guide.mdx", "second");
  const third = commit("sendify-docs/guide.mdx", "third");
  assert.equal(publish(clone, record(third)).published, true);
  assert.equal(publish(clone, record(second)).published, false);
  assert.equal(guide(), "third");
  assert.equal(files(), "sendify-docs/guide.mdx");
  const repository = openRepository(clone);
  assert.equal(repository.source(repository.live()), third);

  // Each publish can be traced to the SDK archive that its examples were checked with.
  assert.deepEqual(new Set(records().map(({ source }) => source)), new Set([first, third]));
  assert.ok(records().every(({ sdk }) => sdk.integrity === "sha512-fixture"));
  const fourth = commit("sendify-docs/guide.mdx", "fourth");
  assert.throws(() => publish(clone, { source: fourth, checkedAt: "2027-01-02" }), /names no SDK archive/);
  assert.equal(guide(), "third");
});

test("a rollback stays in place until the guides on main change", (t) => {
  const { clone, commit, guide } = createRepository(t);
  const good = publish(clone, record(commit("sendify-docs/guide.mdx", "good")));
  const bad = publish(clone, record(commit("sendify-docs/guide.mdx", "bad")));
  assert.equal(guide(), "bad");
  rollBack(clone, good.tag);
  assert.equal(guide(), "good");

  // Later code changes on main still carry the bad guides.
  const code = commit("server.ts", "code only");
  assert.match(publish(clone, record(code)).reason, /were rolled back/);
  assert.equal(guide(), "good");
  assert.throws(() => rollBack(clone, good.tag), /already has the guides/);
  assert.throws(() => rollBack(clone, "docs-unknown"));

  assert.equal(publish(clone, record(commit("sendify-docs/guide.mdx", "good"))).published, false);
  assert.equal(publish(clone, record(commit("sendify-docs/guide.mdx", "fixed"))).published, true);
  assert.equal(guide(), "fixed");

  // A mistaken rollback is undone by choosing the newer release.
  rollBack(clone, good.tag);
  rollBack(clone, bad.tag);
  assert.equal(guide(), "bad");
});
