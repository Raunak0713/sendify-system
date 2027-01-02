import assert from "node:assert/strict";
import { test } from "node:test";
import { openExample } from "./app.mjs";

const isSend = (request) => request.method() === "POST" && request.headers()["next-action"] !== undefined;

test("keeps the message after a failure and delivers it once after a retry", async (context) => {
  const example = await openExample(context);
  const { page, bell, panel, message, send, result } = await example.visit();
  await page.getByRole("button", { name: "Notifications (0 notifications)" }).waitFor();

  await message.fill("   ");
  await send.click();
  await result.getByText("Enter a message to send.").waitFor();
  assert.equal(await message.evaluate((element) => element === document.activeElement), true);
  assert.equal(await message.getAttribute("aria-invalid"), "true");

  await example.stopServices();
  await message.fill("Keep this draft");
  await send.click();
  await result.getByText(/^Couldn't reach the sandbox\./).waitFor();
  assert.equal(await message.inputValue(), "Keep this draft");

  // The sandbox accepts this send, but its answer never reaches the page.
  await example.startServices();
  let lost = 0;
  await page.route(example.origin, async (route) => {
    if (!isSend(route.request()) || lost > 0) return route.fallback();
    lost += 1;
    await route.fetch();
    return route.abort();
  });
  await send.click();
  await result.getByText(/^Couldn't reach the app\./).waitFor();
  assert.equal(await message.inputValue(), "Keep this draft");
  assert.equal(example.counts().notifications, 1);

  await send.click();
  await result.getByText("Sent. Open the bell to read it.").waitFor();
  assert.equal(example.counts().notifications, 1, "The retry sent a second notification");
  await bell.click();
  await panel.getByText("Keep this draft").waitFor();
  assert.equal(await panel.getByText("Keep this draft").count(), 1);
});

test("shows a slow send as pending and ignores repeated submissions", async (context) => {
  const example = await openExample(context);
  const { page, message, send, result } = await example.visit();
  let sends = 0;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(example.origin, async (route) => {
    if (!isSend(route.request())) return route.fallback();
    sends += 1;
    await held;
    return route.continue();
  });

  await message.press("Enter");
  await page.getByRole("button", { name: "Sending…" }).waitFor();
  await message.press("Enter");
  await send.click({ force: true }); // Playwright would otherwise wait for aria-disabled to clear.
  release();
  await result.getByText("Sent. Open the bell to read it.").waitFor();
  assert.equal(sends, 1);
  assert.equal(example.counts().notifications, 1);
});

test("sends from a touch screen", async (context) => {
  const example = await openExample(context);
  const { bell, panel, send, result } = await example.visit({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await send.tap();
  await result.getByText("Sent. Open the bell to read it.").waitFor();
  await bell.tap();
  await panel.getByText("Your order has shipped.").waitFor();
});
