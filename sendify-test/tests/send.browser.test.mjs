import assert from "node:assert/strict";
import { test } from "node:test";
import { openExample } from "./app.mjs";

test("sends from a touch screen", async (context) => {
  const example = await openExample(context);
  const { bell, panel, send, result } = await example.visit({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await send.tap();
  await result.getByText("Sent. Open the bell to read it.").waitFor();
  await bell.tap();
  await panel.getByText("Your order has shipped.").waitFor();
});
