// Runs the publishing steps against a temporary repository.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { liveBranch, openRepository, publish } from "./publish.mjs";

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
    guide: () => run(join(directory, "origin.git"), "show", `${liveBranch}:sendify-docs/guide.mdx`),
  };
}

test("each checked commit that changes the guides is published once, and never replaced by an older one", (t) => {
  const { clone, commit, files, guide } = createRepository(t);
  const first = commit("sendify-docs/guide.mdx", "first");
  assert.equal(publish(clone, first).published, true);
  assert.equal(guide(), "first");

  const code = commit("server.ts", "code only");
  assert.deepEqual(publish(clone, code), { published: false, reason: "The guides didn't change" });
  const second = commit("sendify-docs/guide.mdx", "second");
  const third = commit("sendify-docs/guide.mdx", "third");
  assert.equal(publish(clone, third).published, true);
  assert.equal(publish(clone, second).published, false);
  assert.equal(guide(), "third");
  assert.equal(files(), "sendify-docs/guide.mdx");
  const repository = openRepository(clone);
  assert.equal(repository.source(repository.live()), third);
});
