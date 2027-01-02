// Opens the real feed in each state that feed-states.mdx shows, and compares the page's text with it.
// Usage: node sendify-docs/scripts/capture-feed.mjs           checks the states in both themes
//        node sendify-docs/scripts/capture-feed.mjs --write   also replaces the pictures in images/feed
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { app, docs } from "./docs.mjs";

const write = process.argv.includes("--write");
const fromApp = createRequire(join(app, "package.json"));
const { chromium } = fromApp("playwright-core");
const esbuild = createRequire(fromApp.resolve("vite"))("esbuild");
const relayEntry = join(docs, "../sendify-socket/dist/relay.js");
if (!existsSync(relayEntry)) throw new Error("Build the relay first. See README.md.");
const { createRelay } = createRequire(import.meta.url)(relayEntry);

const scope = { projectId: "fixture-project", developerUserId: "acct_7k2m9x" };
const minute = 60_000;
const rows = () => [
  { _id: "fixture-3", _creationTime: Date.now() - 2 * minute, content: "Order 1042 has shipped.", buttonText: "Track order", buttonUrl: "https://shop.example/orders/1042" },
  { _id: "fixture-2", _creationTime: Date.now() - 65 * minute, content: "Your refund for order 1038 is complete." },
  { _id: "fixture-1", _creationTime: Date.now() - 26 * 60 * minute, content: "Sam commented on your review." },
];

/** `shows` is the text that identifies a state. The guide must quote it, and the feed must display it.
 * `also` is only expected in the feed. It includes "Live updates on", which is there for screen readers. */
const states = [
  { name: "loading", history: "held", shows: ["Loading notifications…"] },
  { name: "empty", history: [], shows: ["No notifications yet"], also: ["Live updates on"] },
  { name: "notifications", history: "rows", shows: [], also: ["Live updates on", "Order 1042 has shipped.", "Track order"] },
  { name: "offline", history: "rows", relay: false, shows: ["Live updates temporarily offline", "Reconnect live updates"] },
  { name: "failed", history: "failed", shows: ["Failed to load notifications", "Unable to load notifications. Please try again.", "Retry"] },
  { name: "expired", session: false, shows: ["Notification session expired or unavailable. Sign in to reconnect."] },
];

const html = (bundle) => `<!doctype html><html lang="en"><meta charset="utf-8"><style>
  body { margin: 0; font-family: system-ui, sans-serif; } body[data-theme="dark"] { background: #18181b; } body[data-theme="light"] { background: #f4f4f5; }
  #root { display: flex; justify-content: center; padding-top: 16px; }
</style><body><div id="root"></div><script>${bundle.replaceAll("</script", "<\\/script")}</script></body></html>`;

let relay;
let browser;
let site;
try {
  const bundle = await esbuild.build({
    stdin: {
      resolveDir: app, loader: "tsx", contents: `
        import { createRoot } from "react-dom/client";
        import { NotificationFeed } from "sendify/client";
        const query = new URLSearchParams(location.search);
        document.body.dataset.theme = query.get("theme")!;
        const getRecipientSession = async () => query.get("session") === "false" ? null
          : { recipientSession: "a".repeat(43), expiresAt: Date.now() + 3_600_000 };
        createRoot(document.getElementById("root")!).render(<NotificationFeed projectId="${scope.projectId}" userId="${scope.developerUserId}"
          theme={query.get("theme") as "light" | "dark"} getRecipientSession={getRecipientSession} baseUrl="" socketUrl={query.get("relay")!} />);`,
    },
    bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  });
  let behavior;
  site = createServer((req, res) => {
    if (!req.url.startsWith("/api/")) return res.writeHead(200, { "Content-Type": "text/html" }).end(html(bundle.outputFiles[0].text));
    if (behavior.history === "held") return;
    if (behavior.history === "failed") return res.writeHead(503).end("{}");
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ success: true, notifications: behavior.history === "rows" ? rows() : behavior.history, nextCursor: null }));
  }).listen(0, "127.0.0.1");
  await once(site, "listening");
  const origin = `http://127.0.0.1:${site.address().port}`;
  relay = createRelay({
    frontendOrigin: origin, publisherToken: "fixture-publisher-token-for-docs-only",
    resolveRecipient: async () => ({ ...scope, expiresAt: Date.now() + 3_600_000 }), authorizePublication: async () => true,
  });
  relay.server.listen(0, "127.0.0.1");
  await once(relay.server, "listening");
  const relayOrigin = `http://127.0.0.1:${relay.server.address().port}`;

  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  const guide = readFileSync(join(docs, "feed-states.mdx"), "utf8");
  for (const state of states) {
    behavior = state;
    for (const theme of ["light", "dark"]) {
      const context = await browser.newContext({ viewport: { width: 452, height: 500 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      // Nothing listens on the discard port, so this relay is always unreachable.
      await page.goto(`${origin}/?${new URLSearchParams({ theme, session: String(state.session !== false), relay: state.relay === false ? "http://127.0.0.1:9" : relayOrigin })}`);
      await page.getByRole("button", { name: /^Notifications \(/ }).click();
      const panel = page.getByRole("dialog");
      for (const text of [...state.shows, ...state.also ?? []]) await panel.getByText(text, { exact: true }).first().waitFor();
      for (const text of state.shows) assert.ok(guide.includes(`**${text}**`), `feed-states.mdx does not quote "${text}" for the ${state.name} state`);
      const picture = `/images/feed/${state.name}-${theme}.png`;
      assert.ok(guide.includes(`src="${picture}"`), `feed-states.mdx does not show ${picture}`);
      if (write) {
        // Let the entrance animations and the focus change settle.
        await page.waitForTimeout(800);
        const box = await panel.boundingBox();
        mkdirSync(join(docs, "images/feed"), { recursive: true });
        writeFileSync(join(docs, picture), await page.screenshot({ clip: { x: 0, y: 0, width: 452, height: Math.ceil(box.y + box.height + 16) } }));
      }
      await context.close();
    }
  }
  console.log(`The feed showed all ${states.length} states from the guide in both themes${write ? ", and their pictures were replaced" : ""}.`);
} finally {
  await browser?.close();
  relay?.io.close();
  relay?.server.closeAllConnections();
  site?.closeAllConnections();
  site?.close();
}
