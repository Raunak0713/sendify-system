// Copies the guides from a commit whose checks passed to the branch that Mintlify publishes.
// That branch holds this folder only. Each of its commits names the commit it came from.
// The Documentation workflow runs this after every check. Nothing else should push to the branch.
// Each publish is tagged with the record of what it was checked with.
// Usage: node sendify-docs/scripts/publish.mjs <record file>
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const liveBranch = "docs-live";
const author = ["-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com"];

/** Git commands for one clone. Changes reach its `origin` only through `push`. */
export function openRepository(cwd) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
  return {
    git,
    resolve: (commit) => git("rev-parse", "--verify", `${commit}^{commit}`),
    contains: (commit, ancestor) => spawnSync("git", ["merge-base", "--is-ancestor", ancestor, commit], { cwd }).status === 0,
    guides: (commit) => git("rev-parse", `${commit}:sendify-docs`),
    source: (published) => /^Source: ([0-9a-f]{40})$/m.exec(git("show", "--no-patch", "--format=%B", published))?.[1],
    commitGuides(guides, parent, title, source) {
      const tree = execFileSync("git", ["mktree"], { cwd, encoding: "utf8", input: `040000 tree ${guides}\tsendify-docs\n` }).trim();
      return git(...author, "commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", `${title}\n\nSource: ${source}`);
    },
    tag: (name, commit, message) => git(...author, "tag", "--annotate", name, commit, "--message", message),
    live() {
      if (git("ls-remote", "--heads", "origin", liveBranch) === "") return null;
      git("fetch", "--quiet", "origin", `+refs/heads/${liveBranch}:refs/remotes/origin/${liveBranch}`);
      return git("rev-parse", `refs/remotes/origin/${liveBranch}`);
    },
    // Never forced, so two publishes at once can't undo each other.
    push: (...refs) => git("push", "--quiet", "--atomic", "origin", ...refs),
  };
}

export function publish(cwd, record) {
  const repository = openRepository(cwd);
  const source = repository.resolve(record.source);
  if (!/^sha512-/.test(record.sdk?.integrity ?? "") || !record.sdk.version) throw new Error("The record names no SDK archive");
  const live = repository.live();
  // A slow run for an older commit must not replace a newer one.
  if (live && repository.contains(repository.source(live), source)) return { published: false, reason: `${source} is already published` };
  if (live && repository.guides(live) === repository.guides(source)) return { published: false, reason: "The guides didn't change" };

  const revision = repository.commitGuides(repository.guides(source), live, "Publish checked guides", source);
  const tag = `docs-${record.checkedAt.slice(0, 10)}-${source.slice(0, 7)}`;
  repository.tag(tag, revision, JSON.stringify(record, null, 2));
  repository.push(`${revision}:refs/heads/${liveBranch}`, `refs/tags/${tag}`);
  return { published: true, revision, source, tag };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [record] = process.argv.slice(2);
  if (!record) throw new Error("Usage: node sendify-docs/scripts/publish.mjs <record file>");
  const result = publish(process.cwd(), JSON.parse(readFileSync(record, "utf8")));
  console.log(result.published ? `Published ${result.source} on ${liveBranch} as ${result.tag}.` : `Nothing to publish. ${result.reason}.`);
}
