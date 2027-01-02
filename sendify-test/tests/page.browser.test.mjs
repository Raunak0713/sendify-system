import assert from "node:assert/strict";
import { test } from "node:test";
import { openExample } from "./app.mjs";

test("explains itself to a new visitor, sends a sample, and shows it in the SDK's feed", async (context) => {
  const example = await openExample(context);
  const { page, errors, bell, panel, send, result } = await example.visit();

  assert.equal(await page.title(), "Sendify example");
  assert.equal(await page.getByRole("heading", { level: 1 }).textContent(), "Sendify example");
  assert.match(await page.getByRole("main").textContent(), /Send yourself a sample notification, then open the bell to read it\./);

  await send.click();
  await result.getByText("Sent. Open the bell to read it.").waitFor();
  await page.getByRole("button", { name: "Notifications (1 notification)" }).waitFor();
  await bell.click();
  await panel.getByText("Your order has shipped.").waitFor();
  // Only this repository's SDK shows this status. The npm release doesn't.
  await panel.getByText("Live updates on").waitFor();

  await page.reload();
  await bell.click();
  await panel.getByText("Your order has shipped.").waitFor();
  assert.deepEqual(errors, []);
});
