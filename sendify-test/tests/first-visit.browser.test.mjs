import assert from "node:assert/strict";
import { test } from "node:test";
import { openExample } from "./app.mjs";

const visitorId = async (page) => (await page.context().cookies()).find(({ name }) => name === "example-visitor")?.value;

test("gives each new visitor one inbox of their own and keeps it when they return", async (context) => {
  const example = await openExample(context);
  const first = await example.visit();
  const id = await visitorId(first.page);
  assert.match(id, /^visitor-[0-9a-f-]{36}$/);
  await first.send.click();
  await first.result.getByText("Sent. Open the bell to read it.").waitFor();

  await first.page.reload();
  await first.page.getByRole("button", { name: "Notifications (1 notification)" }).waitFor();
  assert.equal(await visitorId(first.page), id);

  const second = await example.visit();
  assert.notEqual(await visitorId(second.page), id);
  await second.bell.click();
  await second.panel.getByText("No notifications yet").waitFor();
});

test("loads while the sandbox is unavailable and recovers without a new visitor", async (context) => {
  const example = await openExample(context, { sandboxRunning: false });
  const { page, bell, panel, send, result } = await example.visit();
  const id = await visitorId(page);
  await bell.click();
  const retry = panel.getByRole("button", { name: /try again|retry/i });
  await retry.waitFor();

  await example.startServices();
  await retry.click();
  await panel.getByText("Live updates on").waitFor();
  await panel.getByRole("button", { name: "Close notifications" }).click();
  await send.click();
  await result.getByText("Sent. Open the bell to read it.").waitFor();
  assert.equal(await visitorId(page), id);
  assert.equal(example.counts().notifications, 1);
});

test("issues no session without a visitor or to another site", async (context) => {
  const example = await openExample(context);
  const ask = (headers) => fetch(`${example.origin}/api/session`, { method: "POST", headers });
  assert.equal((await ask({ Origin: example.origin })).status, 401);
  assert.equal((await ask({ Cookie: "example-visitor=someone" })).status, 403);
  assert.equal((await ask({ Cookie: "example-visitor=someone", Origin: "https://other.example.test" })).status, 403);
  assert.equal((await ask({ Cookie: "example-visitor=someone", Origin: "null" })).status, 403);
  for (const path of ["/dashboard", "/onboarding", "/sign-in", "/api/v1/get-notifications"]) {
    assert.equal((await fetch(`${example.origin}${path}`)).status, 404, path);
  }
  assert.deepEqual(example.counts(), { notifications: 0, sends: 0, sessions: 0 });
});
