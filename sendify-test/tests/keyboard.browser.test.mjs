import assert from "node:assert/strict";
import { test } from "node:test";
import { openExample } from "./app.mjs";

const viewports = { wide: { width: 1280, height: 720 }, narrow: { width: 320, height: 568 } };

test("works from the keyboard at wide and narrow widths", async (context) => {
  const example = await openExample(context);
  for (const [name, viewport] of Object.entries(viewports)) {
    const { page, bell, panel, message, send, result } = await example.visit({ viewport });
    const focused = (locator) => locator.evaluate((element) => element === document.activeElement);
    const press = (key) => page.keyboard.press(key);
    await page.getByRole("button", { name: "Notifications (0 notifications)" }).waitFor();

    await press("Tab");
    assert.ok(await focused(bell), `${name}: Tab didn't reach the bell first`);
    await press("Enter");
    await panel.getByText("No notifications yet").waitFor();
    await press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.ok(await focused(bell), `${name}: Escape didn't return focus to the bell`);

    await press("Tab");
    assert.ok(await focused(message), `${name}: Tab didn't reach the message`);
    await page.keyboard.type(`Typed on a ${name} screen`);
    await press("Tab");
    assert.ok(await focused(send), `${name}: Tab didn't reach the send button`);
    await press("Enter");
    await result.getByText("Sent. Open the bell to read it.").waitFor();
    assert.ok(await focused(send), `${name}: sending dropped keyboard focus`);

    await press("Shift+Tab");
    await press("Shift+Tab");
    await press("Enter");
    await panel.getByText(`Typed on a ${name} screen`).waitFor();
    await press("Tab");
    assert.ok(await focused(panel.getByRole("button", { name: "Close notifications" })), `${name}: Tab didn't enter the feed`);
    await press("Enter");
    await panel.waitFor({ state: "hidden" });
    assert.ok(await focused(bell), `${name}: closing didn't return focus to the bell`);
    await page.context().close();
  }
});
