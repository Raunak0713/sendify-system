// Runs the sandbox and the app together. Ctrl+C stops both, and the sandbox forgets everything.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { sandboxOrigin } from "../sandbox/config.mjs";
import { startSandbox } from "../sandbox/server.mjs";
import "./check-sdk.mjs";

const port = process.env.PORT || "3000";
const sandbox = await startSandbox({
  port: Number(new URL(sandboxOrigin()).port || 80),
  allowOrigin: `http://localhost:${port}`,
}).catch((error) => {
  if (error.code !== "EADDRINUSE") throw error;
  console.error(`${sandboxOrigin()} is in use. Stop the other program, or set SENDIFY_SANDBOX_URL to another port.`);
  process.exit(1);
});

const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const app = spawn(process.execPath, [next, "dev", "--hostname", "localhost", "--port", port], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.kill(signal));
app.once("exit", async (code) => {
  await sandbox.close();
  process.exit(code ?? 0);
});
