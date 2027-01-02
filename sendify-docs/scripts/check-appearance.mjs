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
  await page.setViewportSize({ width: 1280, height: 900 });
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

// A 1280-pixel window leaves 640 pixels at 200% zoom and 320 at 400%.
const small = [{ width: 320, height: 640 }, { width: 640, height: 400 }, { width: 320, height: 256 }];

/** Only code and tables may scroll sideways, and only inside themselves. */
async function checkSmallScreens(page, path) {
  await page.goto(`${origin}/${path}`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  for (const viewport of small) {
    await page.setViewportSize(viewport);
    const where = `${path} at ${viewport.width}x${viewport.height}`;
    const problems = await page.evaluate(() => {
      const found = [];
      if (document.documentElement.scrollWidth > innerWidth) found.push(`the page scrolls sideways to ${document.documentElement.scrollWidth}`);
      const scrolls = (element) => {
        for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
          if (/auto|scroll/.test(getComputedStyle(parent).overflowX)) return true;
        }
        return false;
      };
      // Mintlify puts each heading's own link in the page margin.
      for (const element of document.querySelectorAll("main :is(h1, h2, h3, p, li, a, img, pre):not(.anchor-link)")) {
        const { left, right, width } = element.getBoundingClientRect();
        if (width > 0 && (left < -1 || right > innerWidth + 1) && !scrolls(element)) {
          found.push(`${(element.innerText || element.outerHTML).slice(0, 160)} is cut off`);
        }
      }
      return found;
    });
    assert.deepEqual(problems, [], where);
  }
}

/** Cards, the menu, and long code work on a small screen, with a keyboard alone. */
async function checkSmallControls(browser) {
  const context = await browser.newContext({ viewport: small[0], permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  await page.goto(`${origin}/introduction`);
  const titles = [...sources.get(join(docs, "introduction.mdx")).prose.matchAll(/<Card title="([^"]+)"/g)].map(([, title]) => title);
  assert.ok(titles.length > 1);
  for (const title of titles) {
    const card = page.getByRole("main").getByRole("link", { name: title });
    await card.waitFor();
    const { x, width, height } = await card.boundingBox();
    assert.ok(x >= 0 && x + width <= 320 && width >= 240 && height >= 44, `The card "${title}" is ${width} by ${height} at 320 pixels`);
  }

  const tabTo = async (locator, name) => {
    for (let presses = 0; presses < 80; presses++) {
      await page.keyboard.press("Tab");
      if (await locator.evaluateAll((elements) => elements.includes(document.activeElement))) return;
    }
    throw new Error(`Tab didn't reach ${name}`);
  };
  await tabTo(page.getByRole("button", { name: /navigation|menu/i }), "the menu");
  await page.keyboard.press("Enter");
  const entry = page.getByRole("dialog").getByRole("link", { name: "Themes", exact: true });
  await entry.waitFor();
  await tabTo(entry, "Themes in the menu");
  await page.keyboard.press("Enter");
  await page.waitForURL(`${origin}/theme`);

  await page.getByRole("heading", { level: 1, name: "Themes" }).waitFor();
  const [{ code }] = sources.get(join(docs, "theme.mdx")).fences;
  const copy = page.getByRole("button", { name: /^Copy the contents/ }).first();
  await copy.waitFor();
  await tabTo(copy, "the copy button");
  await page.keyboard.press("Enter");
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).length > 0);
  assert.equal((await page.evaluate(() => navigator.clipboard.readText())).trim(), code.trim(), "The copied code differs from the guide");
  const area = page.getByRole("main").locator('[tabindex="0"]').filter({ hasText: "ThemedFeed" }).first();
  await tabTo(area, "the code");
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction((element) => element.scrollLeft > 0, await area.elementHandle());
  await context.close();
}

let browser;
try {
  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  const inTab = async (colorScheme, check) => {
    const context = await browser.newContext({ colorScheme, viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    await check(page);
    await context.close();
  };
  await Promise.all([
    checkSmallControls(browser),
    ...["light", "dark"].map((theme) => inTab(theme, async (page) => {
      for (const width of [320, 1280]) await checkBrand(page, theme, width);
      await checkColors(page, theme);
      for (const path of pages) {
        for (const width of [320, 1280]) await checkPictures(page, path, theme, width);
      }
    })),
    // Headings and layout don't depend on the theme.
    inTab("light", async (page) => { for (const path of pages) await checkOutline(page, path); }),
    inTab("light", async (page) => { for (const path of pages) await checkSmallScreens(page, path); }),
  ]);
  console.log("Each theme showed its own pictures, described once, at both widths, and every table of contents leads to its sections.");
  console.log("Every guide fits a 320-pixel screen and 200% zoom, and the menu, cards, and code work from the keyboard.");
} catch (error) {
  console.error(output().slice(-4_000));
  throw error;
} finally {
  await browser?.close();
  await stop();
}
