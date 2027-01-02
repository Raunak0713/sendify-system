// Opens the guides in the pinned preview and checks what readers see and hear in each theme.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { app, collectSources, docs } from "./docs.mjs";
import { startPreview } from "./preview.mjs";
import { themedImages } from "./structure.mjs";

const { chromium } = createRequire(join(app, "package.json"))("playwright-core");
const { pages, sources } = collectSources();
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

let browser;
try {
  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  await Promise.all(["light", "dark"].map(async (theme) => {
    const context = await browser.newContext({ colorScheme: theme, viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    for (const path of pages) await checkPictures(page, path, theme);
  }));
  console.log("Each theme exposed one described picture at a time.");
} catch (error) {
  console.error(output().slice(-4_000));
  throw error;
} finally {
  await browser?.close();
  await stop();
}
