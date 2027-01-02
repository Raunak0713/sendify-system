// Installs the locked dependencies, then builds this repository's SDK and installs its
// archive the way a customer would. Neither step changes a lockfile.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const example = fileURLToPath(new URL("../", import.meta.url));
const sdk = fileURLToPath(new URL("../../sendify/", import.meta.url));
const run = promisify(execFile);
const npm = async (cwd, ...args) => (await run("npm", args, { cwd, maxBuffer: 50_000_000 })).stdout;

const archives = mkdtempSync(join(tmpdir(), "sendify-example-"));
try {
  console.log("Installing the locked dependencies…");
  await Promise.all([
    npm(sdk, "ci", "--legacy-peer-deps", "--no-audit", "--no-fund"),
    npm(example, "ci", "--no-audit", "--no-fund"),
  ]);
  console.log("Building and installing the SDK…");
  await npm(sdk, "run", "build");
  const archive = (await npm(sdk, "pack", "--ignore-scripts", "--silent", "--pack-destination", archives)).trim();
  await npm(example, "install", "--no-save", "--package-lock=false", "--no-audit", "--no-fund", join(archives, archive));
} finally {
  rmSync(archives, { recursive: true, force: true });
}
console.log("Ready. Start the example with `npm run dev`.");
