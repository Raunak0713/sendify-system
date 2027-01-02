// Builds the app without the developer's settings and fails if anything contacts another computer.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import "../scripts/check-sdk.mjs";

const temporary = mkdtempSync(join(tmpdir(), "example-build-"));
const blockedLog = join(temporary, "blocked.log");
writeFileSync(blockedLog, "");
try {
  const { status } = spawnSync(process.execPath, [createRequire(import.meta.url).resolve("next/dist/bin/next"), "build"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    stdio: "inherit",
    env: {
      PATH: process.env.PATH,
      HOME: temporary,
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      NODE_OPTIONS: `--require ${JSON.stringify(fileURLToPath(new URL("block-external-connections.cjs", import.meta.url)))}`,
      SMOKE_BLOCKED_LOG: blockedLog,
    },
  });
  assert.equal(status, 0, "The build failed");
  assert.equal(readFileSync(blockedLog, "utf8"), "", "The build tried to contact another computer");
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
