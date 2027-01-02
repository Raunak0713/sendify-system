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
  for (const [card, path] of [["Start the Quickstart", "/quickstart"], ["Choose a theme", "/theme"]]) {
    await page.goto(`${origin}/introduction`);
    await page.getByRole("link", { name: card }).click();
    await page.waitForURL(`${origin}${path}`);
  }

  // An old address opens its new guide in one step, for readers and for tools that read Markdown.
  const { redirects = [] } = JSON.parse(readFileSync(join(docs, "docs.json"), "utf8"));
  for (const { source, destination } of redirects) {
    for (const suffix of ["", ".md"]) {
      const response = await fetch(`${origin}${source}${suffix}`, { redirect: "manual" });
      const target = new URL(response.headers.get("location") ?? "", origin);
      assert.ok(response.status >= 300 && response.status < 400, `${source}${suffix} answered ${response.status}`);
      assert.equal(target.pathname, `${destination.split("#")[0]}${suffix}`);
      assert.equal((await fetch(target, { redirect: "manual" })).status, 200, destination);
    }
  }

  // Readers must find the first action, and see what it leads to, at any width.
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${origin}/introduction`);
    const action = await page.getByRole("link", { name: "Start the Quickstart" }).boundingBox();
    const feed = await page.getByRole("img", { name: /^The open feed lists three notifications/ }).filter({ visible: true }).boundingBox();
    assert.ok(action.y + action.height <= 900, `The Quickstart card is below the first screen at ${width} pixels`);
    assert.ok(feed.y > action.y && feed.width > 200 && feed.x + feed.width <= width, `The feed picture doesn't fit at ${width} pixels`);
  }
  console.log(`The pinned preview rendered ${navigationPages().length} guides, and its links stayed in the preview.`);
} catch (error) {
  console.error(output().slice(-4_000));
  throw error;
} finally {
  await browser?.close();
  await stop();
}
