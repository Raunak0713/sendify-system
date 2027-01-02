// Renders every guide with the pinned Mintlify version and compares it with this checkout.
// Then opens the main pages in Chrome and confirms that guide links stay in the preview.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";
import { app, docs, navigationPages } from "./docs.mjs";
import { startPreview } from "./preview.mjs";

const { chromium } = createRequire(join(app, "package.json"))("playwright-core");
const { origin, output, stop } = await startPreview(docs);

let browser;
try {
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
  console.error(output().slice(-4_000));
  throw error;
} finally {
  await browser?.close();
  await stop();
}
