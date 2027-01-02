// Starts the pinned Mintlify preview for a folder of guides.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { docs } from "./docs.mjs";

export async function startPreview(root) {
  const reserved = createServer().listen(0, "localhost");
  await once(reserved, "listening");
  const { port } = reserved.address();
  reserved.close();
  await once(reserved, "close");
  const origin = `http://localhost:${port}`;

  const { scripts } = JSON.parse(readFileSync(join(docs, "package.json"), "utf8"));
  const [command, ...args] = scripts.preview.split(" ");
  if (command !== "mint") throw new Error("The preview script must run mint");
  const mint = spawn(process.execPath, [join(docs, "node_modules/mint/index.js"), ...args, "--port", String(port)], {
    cwd: root, env: { ...process.env, CI: "1", DO_NOT_TRACK: "1" }, detached: true, stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [mint.stdout, mint.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
  const closed = once(mint, "close");
  async function stop() {
    if (mint.exitCode === null) process.kill(-mint.pid, "SIGTERM");
    await closed;
  }

  for (const deadline = Date.now() + 120_000; ;) {
    // The first run downloads the pinned renderer.
    const ready = await fetch(`${origin}/introduction`, { signal: AbortSignal.timeout(20_000) }).then(({ ok }) => ok, () => false);
    if (ready) return { origin, output: () => output, stop };
    if (Date.now() > deadline || mint.exitCode !== null) {
      await stop();
      throw new Error(`The preview did not start\n${output.slice(-4_000)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
