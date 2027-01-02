import assert from "node:assert/strict";
import { test } from "node:test";
import { openExample } from "./app.mjs";

const userIdOf = async (page) => (await page.context().cookies()).find(({ name }) => name === "example-visitor").value;

test("shows slow history as loading, and keeps a notification that arrives before it", async (context) => {
  const example = await openExample(context);
  const { page, reload, bell, panel } = await example.visit();
  // Let this page finish reading, so that the read held below belongs to the reloaded one.
  await bell.click();
  await panel.getByText("Live updates on").waitFor();
  const userId = await userIdOf(page);
  await example.deliver(userId, "Already in history");

  // The first read is answered from before the live notification, but arrives after it.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let reads = 0;
  await page.route(`${example.sandboxOrigin}/api/v1/get-notifications`, async (route) => {
    if (route.request().method() !== "POST" || reads++ > 0) return route.fallback();
    const response = await route.fetch();
    await held;
    return route.fulfill({ response });
  });
  await reload();
  await bell.click();
  await panel.getByText(/Loading/).waitFor();
  await example.deliver(userId, "Arrived while loading");
  release();

  await panel.getByText("Live updates on").waitFor();
  for (const content of ["Already in history", "Arrived while loading"]) {
    await panel.getByText(content).waitFor();
    assert.equal(await panel.getByText(content).count(), 1, content);
  }
});

test("offers a retry when history fails, and keeps a notification that can't be dismissed", async (context) => {
  const example = await openExample(context);
  const { page, reload, bell, panel } = await example.visit();
  await example.deliver(await userIdOf(page), "Still here");

  let failing = true;
  for (const path of ["get-notifications", "delete-notifications"]) {
    await page.route(`${example.sandboxOrigin}/api/v1/${path}`, (route) =>
      failing && route.request().method() === "POST" ? route.abort() : route.fallback());
  }
  await reload();
  await bell.click();
  const retry = panel.getByRole("button", { name: /try again|retry/i });
  await retry.waitFor();
  failing = false;
  await retry.click();
  await panel.getByText("Still here").waitFor();

  failing = true;
  const dismiss = panel.getByRole("button", { name: /^Dismiss/ });
  await dismiss.click();
  await panel.getByRole("alert").waitFor();
  assert.equal(await panel.getByText("Still here").count(), 1);
  failing = false;
  await dismiss.click();
  await panel.getByText("No notifications yet").waitFor();
});

test("reports a lost connection, then recovers what it missed once", async (context) => {
  const example = await openExample(context);
  const { page, bell, panel } = await example.visit();
  await bell.click();
  await panel.getByText("Live updates on").waitFor();

  await example.stopServices();
  await panel.getByText("Live updates temporarily offline").waitFor();
  await example.startServices();
  await example.deliver(await userIdOf(page), "Sent before the feed reconnected");
  await panel.getByText("Live updates on").waitFor();
  await panel.getByText("Sent before the feed reconnected").waitFor();
  await example.deliver(await userIdOf(page), "Sent after");
  await panel.getByText("Sent after").waitFor();
  assert.equal(await panel.getByText("Sent before the feed reconnected").count(), 1);
});
