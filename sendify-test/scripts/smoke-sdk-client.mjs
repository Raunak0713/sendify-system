import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { act, createElement } from "react";
import { renderToString } from "react-dom/server";

const require = createRequire(import.meta.url);
const requireSdkTool = createRequire(new URL("../../sendify/package.json", import.meta.url));
const { JSDOM } = requireSdkTool("jsdom");
const demoRoot = fileURLToPath(new URL("../", import.meta.url));
const variant = process.argv[2];
assert.ok(variant === "published" || variant === "candidate", "Expected published or candidate");

const manifestPath = require.resolve("sendify/package.json");
const manifest = require(manifestPath);
const clientEntry = variant === "candidate" ? "sendify/client" : "sendify";
const serverEntry = variant === "candidate" ? "sendify/server" : "sendify";

// The type probe resolves both imports as the consumer will resolve them.
const temporary = mkdtempSync(join(demoRoot, ".sdk-type-probe-"));
try {
  const probe = join(temporary, "entries.mts");
  writeFileSync(probe, `
import { createElement } from "react";
import { NotificationFeed } from "${clientEntry}";
import { Sendify } from "${serverEntry}";

export const feed = createElement(NotificationFeed, {
  userId: "fixture-recipient",
  baseUrl: "http://127.0.0.1:1",
  socketUrl: "http://127.0.0.1:1",
});
export const sender = new Sendify("fixture-key", "fixture-project", { baseUrl: "https://self-hosted.example.test" });
`);
  execFileSync(process.execPath, [
    require.resolve("typescript/bin/tsc"), "--noEmit", "--strict",
    "--module", "Node16", "--target", "ES2022", probe,
  ], { stdio: "inherit" });
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

const clientModule = variant === "candidate"
  ? clientEntry
  : pathToFileURL(join(dirname(manifestPath), manifest.module)).href;
const { NotificationFeed } = await import(clientModule);
const { Sendify } = await import(serverEntry);
assert.equal(typeof Sendify, "function");
if (variant === "candidate") {
  const clientBundle = readFileSync(
    join(dirname(manifestPath), manifest.exports["./client"].import.default),
    "utf8",
  );
  assert.equal(/x-api-key/.test(clientBundle), false, "The browser entry must not carry sender credential handling");
  execFileSync(process.execPath, ["--conditions=react-server", "--input-type=module", "-e", `
    import { Sendify } from "sendify/server";
    new Sendify("fixture-key", "fixture-project", { baseUrl: "http://127.0.0.1:1", allowInsecureLoopback: true });
  `], { cwd: demoRoot, stdio: "inherit" });
}

const content = "Synthetic SDK consumer notification";
const feed = createElement(NotificationFeed, {
  userId: "fixture-recipient",
  projectId: "fixture-project",
  getRecipientSession: async () => ({
    recipientSession: "a".repeat(43),
    expiresAt: Date.now() + 60_000,
  }),
  baseUrl: "http://127.0.0.1:1",
  socketUrl: "http://127.0.0.1:1",
});
const dom = new JSDOM(`<main id="root">${renderToString(feed)}</main>`, {
  url: "http://127.0.0.1:1",
  pretendToBeVisual: true,
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { hydrateRoot } = await import("react-dom/client");
const container = document.getElementById("root");
const reportedErrors = [];
const originalError = console.error;
const originalFetch = globalThis.fetch;
let hydrated;
let historyReads = 0;
console.error = (...args) => reportedErrors.push(args);
globalThis.fetch = async (url) => {
  assert.equal(url, "http://127.0.0.1:1/api/v1/get-notifications");
  historyReads += 1;
  return Response.json({
    success: true,
    notifications: [{ _id: "fixture-notification", content }],
  });
};

// The bell is a native button in current candidates and a role="button" element
// in older published artifacts.
const findBell = () =>
  container.querySelector('button[aria-label^="Notifications"]') ??
  container.querySelector('[role="button"]');

try {
  const trigger = findBell();
  assert.ok(trigger);
  await act(async () => {
    hydrated = hydrateRoot(container, feed, {
      onRecoverableError(error) {
        reportedErrors.push(error);
      },
    });
  });
  assert.equal(findBell(), trigger, "Should reuse the server-rendered element");

  await act(async () => {
    trigger.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  assert.match(container.querySelector('[role="dialog"]')?.textContent ?? "", new RegExp(content));
  assert.equal(historyReads, 1);
} finally {
  if (hydrated) act(() => hydrated.unmount());
  dom.window.close();
  globalThis.fetch = originalFetch;
  console.error = originalError;
}
assert.deepEqual(reportedErrors, [], "Expected no client or hydration errors");
console.log(`sendify@${manifest.version} (${variant}) rendered and hydrated the notification feed`);
