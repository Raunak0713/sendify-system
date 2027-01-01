import { execFileSync } from "node:child_process"
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const [archive, ...extra] = process.argv.slice(2)
if (!archive || extra.length) throw new Error("Usage: npm run verify:runtime -- <sdk-archive.tgz>")

const workspace = mkdtempSync(join(tmpdir(), "sendify-runtime-"))
try {
  writeFileSync(join(workspace, "package.json"), '{"name":"sendify-runtime-fixture","private":true}\n')
  copyFileSync(new URL("../fixtures/server-runtime/send.mjs", import.meta.url), join(workspace, "send.mjs"))
  execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", resolve(archive)], {
    cwd: workspace,
    stdio: "inherit",
  })
  execFileSync(process.execPath, ["send.mjs"], { cwd: workspace, stdio: "inherit" })
} finally {
  rmSync(workspace, { recursive: true, force: true })
}
