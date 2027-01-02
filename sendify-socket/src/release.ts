import { readFileSync } from "node:fs"
import { join } from "node:path"

const commit = /^[0-9a-f]{40}$/

/** The commit this build came from: the release record, then the host's own variable. */
export function readRevision(env: NodeJS.ProcessEnv, recordPath = join(__dirname, "../release.json")) {
  try {
    const { revision } = JSON.parse(readFileSync(recordPath, "utf8")) as { revision?: unknown }
    if (typeof revision === "string" && commit.test(revision)) return revision
  } catch {
    // Only packaged releases carry a record.
  }
  const hosted = env.RENDER_GIT_COMMIT
  return hosted && commit.test(hosted) ? hosted : "unknown"
}
