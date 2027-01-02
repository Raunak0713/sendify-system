// Opens the guides in the pinned preview and checks what readers see and hear in each theme.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { app, collectSources, docs } from "./docs.mjs";
import { startPreview } from "./preview.mjs";
import { outline, themedImages } from "./structure.mjs";

const { chromium } = createRequire(join(app, "package.json"))("playwright-core");
const { pages, sources } = collectSources();
const config = JSON.parse(readFileSync(join(docs, "docs.json"), "utf8"));
const { origin, output, stop } = await startPreview(docs);

/** A screen reader hears the picture for the current theme once, with the description from the guide. */
async function checkPictures(page, path, where) {
  const pictures = themedImages(sources.get(join(docs, `${path}.mdx`)).prose);
  if (pictures.length === 0) return;
  await page.goto(`${origin}/${path}`);
  const exposed = page.getByRole("main").getByRole("img", { name: /./ });
  await exposed.first().waitFor();
  const names = (await page.getByRole("main").ariaSnapshot()).match(/(?<=- img ").*(?=")/g);
  assert.deepEqual(names, pictures.map(({ alt }) => alt), `${path}, ${where}: the exposed pictures differ from the guide`);
}

/** The header shows the logo for the current theme at the page's width, and the tab icon opens. */
async function checkBrand(page, theme, width) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${origin}/introduction`);
  const logo = page.getByRole("banner").getByRole("img").first();
  await logo.waitFor();
  const { src, loaded } = await logo.evaluate(async (image) => {
    await image.decode();
    return { src: new URL(image.currentSrc).pathname, loaded: image.naturalWidth > 0 };
  });
  assert.ok(loaded && src.endsWith(config.logo[theme]), `${theme}, ${width} pixels: the header shows ${src}`);
  const box = await logo.boundingBox();
  assert.ok(box.x >= 0 && box.height >= 16 && box.x + box.width <= width, `${theme}, ${width} pixels: the logo doesn't fit`);
  const icons = await page.locator('link[rel~="icon"]').evaluateAll((links) => links.map(({ href }) => href));
  assert.ok(icons.length > 0, "The page has no tab icon");
  for (const icon of icons) assert.equal((await page.request.get(icon)).status(), 200, icon);
}

/** The headings and the table of contents follow the guide, and each entry leads to its section. */
async function checkOutline(page, path) {
  await page.goto(`${origin}/${path}`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  const entries = page.getByRole("navigation", { name: "On this page" }).getByRole("link");
  await entries.first().waitFor();
  const targets = await entries.evaluateAll((links) => links.map(({ hash }) => decodeURIComponent(hash.slice(1))));
  const headings = await page.locator("main").locator("h1, h2, h3, h4")
    .evaluateAll((elements) => elements.map(({ localName, id }) => ({ level: Number(localName[1]), id })));
  const sections = outline(sources.get(join(docs, `${path}.mdx`)).prose);
  assert.equal(headings.filter(({ level }) => level === 1).length, 1, `${path} needs one page title`);
  assert.deepEqual(headings.filter(({ id }) => id && sections.some((section) => section.id === id)),
    sections.map(({ level, id }) => ({ level, id })), `${path}: the rendered headings differ from the guide`);
  assert.deepEqual(targets, sections.map(({ id }) => id), `${path}: the table of contents differs from the headings`);
}

let browser;
try {
  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  await Promise.all(["light", "dark"].map(async (theme) => {
    const context = await browser.newContext({ colorScheme: theme, viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    for (const width of [320, 1280]) await checkBrand(page, theme, width);
    for (const path of pages) {
      await checkPictures(page, path, theme);
      // The headings don't depend on the theme.
      if (theme === "light") await checkOutline(page, path);
    }
  }));
  console.log("Each theme exposed one described picture at a time, and every table of contents leads to its sections.");
} catch (error) {
  console.error(output().slice(-4_000));
  throw error;
} finally {
  await browser?.close();
  await stop();
}
