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
async function checkPictures(page, path, theme, width) {
  const where = `${theme}, ${width} pixels`;
  const pictures = themedImages(sources.get(join(docs, `${path}.mdx`)).prose);
  if (pictures.length === 0) return;
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${origin}/${path}`);
  const exposed = page.getByRole("main").getByRole("img", { name: /./ });
  await exposed.first().waitFor();
  const names = (await page.getByRole("main").ariaSnapshot()).match(/(?<=- img ").*(?=")/g);
  assert.deepEqual(names, pictures.map(({ alt }) => alt), `${path}, ${where}: the exposed pictures differ from the guide`);

  const shown = [];
  for (const picture of await exposed.all()) {
    await picture.scrollIntoViewIfNeeded();
    shown.push(await picture.evaluate(async (image) => {
      await image.decode();
      const { left, right, width: size } = image.getBoundingClientRect();
      return { file: new URL(image.currentSrc).pathname, fits: size > 200 && left >= 0 && right <= innerWidth };
    }));
  }
  assert.equal(shown.length, pictures.length);
  shown.forEach(({ file, fits }, index) => {
    assert.ok(file.endsWith(pictures[index][theme]), `${path}, ${where}: shows ${file} in place of ${pictures[index][theme]}`);
    assert.ok(fits, `${path}, ${where}: ${file} doesn't fit`);
  });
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

/** The contrast between an element's color, or its focus ring, and the solid color behind it. */
const contrast = (locator, property) => locator.evaluate((element, property) => {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  // The canvas turns every CSS color format into numbers, and paints see-through colors over what is behind them.
  const paint = (colors) => {
    canvas.clearRect(0, 0, 1, 1);
    for (const color of colors) { canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); }
    return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const backgrounds = [];
  for (let parent = element; parent; parent = parent.parentElement) backgrounds.unshift(getComputedStyle(parent).backgroundColor);
  const luminance = (colors) => paint(colors).map((value) => value / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const [light, dark] = [luminance(backgrounds), luminance([...backgrounds, getComputedStyle(element)[property]])].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}, property);

/** Text needs a contrast of 4.5, and icons, underlines, and focus rings need 3. */
async function checkColors(page, theme) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${origin}/theme`);
  const main = page.getByRole("main");
  const link = main.getByRole("link", { name: "feed setup" });
  const copy = main.getByRole("button", { name: /^Copy the contents/ }).first();
  const button = page.getByRole("link", { name: config.navbar.primary.label });
  const current = page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Themes" });
  const other = page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Testing" });
  await current.waitFor();
  const measured = [];
  const expectContrast = async (role, locator, property, minimum) => {
    const ratio = await contrast(locator, property);
    measured.push(`${role} ${ratio.toFixed(1)}`);
    assert.ok(ratio >= minimum, `${theme}: ${role} has a contrast of ${ratio.toFixed(2)}, and needs ${minimum}`);
  };
  for (const [role, locator] of [["link", link], ["button label", button], ["current page", current], ["other page", other],
    ["text", main.getByText("The feed is dark unless")]]) await expectContrast(role, locator, "color", 4.5);
  await expectContrast("link underline", link, "borderBottomColor", 3);
  await expectContrast("copy icon", copy, "color", 3);

  // Color isn't the only sign of a link or of the page that is open.
  assert.notEqual(await link.evaluate((element) => getComputedStyle(element).borderBottomWidth), "0px", `${theme}: links have no underline`);
  assert.equal(await current.getAttribute("aria-current"), "page");
  const underline = () => link.evaluate((element) => getComputedStyle(element).borderBottomWidth);
  const resting = await underline();
  await link.hover();
  await page.waitForTimeout(300);
  assert.notEqual(await underline(), resting, `${theme}: a link looks the same under the pointer`);

  // Every control on the page shows a ring when Tab reaches it.
  const reached = new Set();
  await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
  for (let presses = 0; presses < 60; presses++) {
    await page.keyboard.press("Tab");
    const focused = page.locator(":focus");
    if (await focused.count() === 0) break;
    const { name, style, width } = await focused.evaluate((element) => {
      const { outlineStyle, outlineWidth } = getComputedStyle(element);
      return { name: element.getAttribute("aria-label") || element.innerText.trim().slice(0, 40), style: outlineStyle, width: parseFloat(outlineWidth) };
    });
    assert.ok(style !== "none" && width >= 1, `${theme}: "${name}" shows no focus ring`);
    const ratio = await contrast(focused, "outlineColor");
    assert.ok(ratio >= 3, `${theme}: the focus ring on "${name}" has a contrast of ${ratio.toFixed(2)}`);
    reached.add(name);
  }
  for (const name of ["Themes", "Testing", "feed setup", config.navbar.primary.label]) assert.ok(reached.has(name), `${theme}: Tab didn't reach "${name}"`);
  assert.ok([...reached].some((name) => name.startsWith("Copy the contents")), `${theme}: Tab didn't reach the copy button`);
  console.log(`${theme}: ${measured.join(", ")}`);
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
    await checkColors(page, theme);
    for (const path of pages) {
      for (const width of [320, 1280]) await checkPictures(page, path, theme, width);
      // The headings don't depend on the theme.
      if (theme === "light") await checkOutline(page, path);
    }
  }));
  console.log("Each theme showed its own pictures, described once, at both widths, and every table of contents leads to its sections.");
} catch (error) {
  console.error(output().slice(-4_000));
  throw error;
} finally {
  await browser?.close();
  await stop();
}
