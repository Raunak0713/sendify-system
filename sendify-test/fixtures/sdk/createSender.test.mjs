import assert from "node:assert/strict";
import { test } from "node:test";
import { Sendify } from "sendify";
import { createSender } from "./createSender.mts";

test("constructs the installed SDK in Node without making a network request", (context) => {
  const fetch = context.mock.method(globalThis, "fetch", () => {
    assert.fail("The SDK constructor should not make a network request.");
  });
  const sender = createSender({ apiKey: "synthetic-sdk-key", projectId: "synthetic-sdk-project" });

  assert.ok(sender instanceof Sendify);
  assert.equal(fetch.mock.callCount(), 0);
});

test("names either missing constructor setting before initializing the SDK", () => {
  assert.throws(() => createSender({ projectId: "synthetic-sdk-project" }), /DEMO_SDK_API_KEY/);
  assert.throws(() => createSender({ apiKey: "synthetic-sdk-key" }), /DEMO_SDK_PROJECT_ID/);
});
