import assert from "node:assert/strict";
import { test } from "node:test";
import { openExample } from "./app.mjs";

test("explains itself to a new visitor, sends a sample, and shows it in the SDK's feed", async (context) => {
  const example = await openExample(context);
  const { page, reload, errors, bell, panel, send, result } = await example.visit();

  assert.equal(await page.title(), "Sendify example");
  assert.equal(await page.getByRole("heading", { level: 1 }).textContent(), "Sendify example");
  assert.equal(await page.getByRole("banner").getByRole("heading", { level: 1 }).count(), 1);
  assert.match(await page.getByRole("main").textContent(), /Send yourself a sample notification, then open the bell to read it\./);

  await send.click();
  await result.getByText("Sent. Open the bell to read it.").waitFor();
  await page.getByRole("button", { name: "Notifications (1 notification)" }).waitFor();
  await bell.click();
  await panel.getByText("Your order has shipped.").waitFor();
  // Only this repository's SDK shows this status. The npm release doesn't.
  await panel.getByText("Live updates on").waitFor();

  await reload();
  await bell.click();
  await panel.getByText("Your order has shipped.").waitFor();
  assert.deepEqual(errors, []);
});

// A 640-pixel-wide viewport is what a 1280-pixel window leaves at 200% zoom.
const viewports = [{ width: 320, height: 568 }, { width: 640, height: 360 }, { width: 320, height: 256 }];

test("fits narrow, zoomed, and short screens with a long unbroken message", async (context) => {
  const example = await openExample(context);
  const long = "W".repeat(280);
  for (const viewport of viewports) {
    const size = `${viewport.width}x${viewport.height}`;
    const { page, bell, panel, message, send, result } = await example.visit({ viewport });
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    const visible = async (locator, name) => {
      // Start from the top, so that focusing has to bring the control into view.
      await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
      await locator.focus();
      const box = await locator.boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height,
        `${size}: ${name} is clipped at ${JSON.stringify(box)}`);
    };

    await message.fill(long);
    await visible(message, "the message");
    await visible(send, "the send button");
    await send.click();
    await result.getByText("Sent. Open the bell to read it.").waitFor();
    assert.ok(await fits(), `${size}: the page scrolls sideways`);

    await visible(bell, "the bell");
    await bell.click();
    await panel.getByText(long).waitFor();
    await page.waitForTimeout(600); // The panel's opening animation scales it.
    await visible(panel.getByRole("button", { name: "Close notifications" }), "the close button");
    await visible(panel.getByRole("button", { name: /^Dismiss/ }), "the dismiss button");
    assert.ok(await fits(), `${size}: the open feed scrolls sideways`);
    await page.context().close();
  }
});
