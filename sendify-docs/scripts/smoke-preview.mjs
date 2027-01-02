// Renders every guide with the pinned Mintlify version and compares it with this checkout.
// Then opens the main pages in Chrome and confirms that guide links stay in the preview.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import { app, docs, navigationPages } from "./docs.mjs";

const { chromium } = createRequire(join(app, "package.json"))("playwright-core");
const reserved = createServer().listen(0, "localhost");
await once(reserved, "listening");
const { port } = reserved.address();
reserved.close();
await once(reserved, "close");
const origin = `http://localhost:${port}`;

const { scripts } = JSON.parse(readFileSync(join(docs, "package.json"), "utf8"));
const [command, ...args] = scripts.preview.split(" ");
assert.equal(command, "mint");
const mint = spawn(process.execPath, [join(docs, "node_modules/mint/index.js"), ...args, "--port", String(port)], {
  cwd: docs, env: { ...process.env, CI: "1", DO_NOT_TRACK: "1" }, detached: true, stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
for (const stream of [mint.stdout, mint.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
const closed = once(mint, "close");

let browser;
try {
  for (const deadline = Date.now() + 120_000; ;) {
    // The first run downloads the pinned renderer.
    const ready = await fetch(`${origin}/introduction`, { signal: AbortSignal.timeout(20_000) }).then(({ ok }) => ok, () => false);
    if (ready) break;
    if (Date.now() > deadline || mint.exitCode !== null) throw new Error("The preview did not start");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await promisify(execFile)(process.execPath, [join(docs, "scripts/check-live.mjs"), origin]);

  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  const page = await browser.newPage();
  page.setDefaultTimeout(30_000);
  for (const path of navigationPages()) {
    const response = await page.goto(`${origin}/${path}`, { waitUntil: "domcontentloaded" });
    assert.equal(response.status(), 200, path);
    const [, title] = /^title: "(.+)"$/m.exec(readFileSync(join(docs, `${path}.mdx`), "utf8"));
    await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor();
  }
  for (const [card, path] of [["Build a test page", "/quickstart"], ["Choose a theme", "/theme"]]) {
    await page.goto(`${origin}/introduction`);
    await page.getByRole("link", { name: card }).click();
    await page.waitForURL(`${origin}${path}`);
  }
  console.log(`The pinned preview rendered ${navigationPages().length} guides, and its links stayed in the preview.`);
} catch (error) {
  console.error(output.slice(-4_000));
  throw error;
} finally {
  await browser?.close();
  if (mint.exitCode === null) process.kill(-mint.pid, "SIGTERM");
  await closed;
}
