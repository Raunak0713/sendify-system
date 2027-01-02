// Builds the client from the separate-server guide with Vite, opens it in Chrome, then runs its Express
// routes against a loopback stand-in for the Sendify API.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, collectSources, writeExamples } from "./docs.mjs";

writeExamples([...collectSources().sources.values()]);
const fromApp = createRequire(join(app, "package.json"));
const { build } = await import(pathToFileURL(fromApp.resolve("vite")).href);
const { chromium } = fromApp("playwright-core");
const esbuild = createRequire(fromApp.resolve("vite"))("esbuild");

const sendKey = "fixture-send-key-for-react-guide";
const projectId = "fixture-project-for-react-guide";
mkdirSync(join(app, ".next"), { recursive: true });
const output = mkdtempSync(join(app, ".next/react-guide-"));
const servers = [];
let browser;
async function listen(server) {
  servers.push(server);
  if (!server.listening) await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

try {
  // The reader's Vite template supplies these two files.
  const client = join(app, "client");
  writeFileSync(join(client, "index.html"), '<div id="root"></div><script type="module" src="/src/main.tsx"></script>\n');
  writeFileSync(join(client, "src/main.tsx"), `import { createRoot } from "react-dom/client";
import { Inbox } from "./inbox";
createRoot(document.getElementById("root")!).render(<Inbox accountId="fixture-account" />);
`);
  writeFileSync(join(client, ".env"), `VITE_SENDIFY_PROJECT_ID=${projectId}\nSENDIFY_API_KEY=${sendKey}\n`);
  await build({ root: client, logLevel: "warn", build: { outDir: join(output, "client"), emptyOutDir: true } });
  const bundle = readdirSync(join(output, "client/assets")).map((file) => readFileSync(join(output, "client/assets", file), "utf8")).join("\n");
  assert.ok(bundle.includes(projectId), "The browser build is missing its project ID");
  assert.ok(!bundle.includes(sendKey), "The browser build contains the send key");

  const site = await listen(createServer((req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    if (path !== "/" && !path.startsWith("/assets/")) return res.writeHead(401).end();
    res.setHeader("Content-Type", path === "/" ? "text/html" : path.endsWith(".css") ? "text/css" : "text/javascript");
    res.end(readFileSync(join(output, "client", path === "/" ? "index.html" : path)));
  }).listen(0, "127.0.0.1"));
  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  const page = await browser.newPage();
  await page.route("**/*", (route) => new URL(route.request().url()).origin === site ? route.continue() : route.abort());
  await page.goto(site);
  await page.getByRole("button", { name: /^Notifications \(/ }).click({ timeout: 20_000 });
  await page.getByRole("dialog").waitFor({ timeout: 20_000 });

  const sends = [];
  const api = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    sends.push({ key: req.headers["x-api-key"], userIds: JSON.parse(text).userIds });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ success: true, notificationId: "notification-1", delivery: "queued" }));
  }).listen(0, "127.0.0.1");
  const origin = "http://localhost:5173";
  Object.assign(process.env, {
    NODE_ENV: "test", APP_ORIGIN: origin, SENDIFY_API_KEY: sendKey, SENDIFY_PROJECT_ID: projectId, SENDIFY_BASE_URL: await listen(api),
  });
  await esbuild.build({
    entryPoints: [join(app, "server/app.ts")], outfile: join(output, "server.mjs"),
    bundle: true, format: "esm", platform: "node", packages: "external", logLevel: "warning",
  });
  const { createApp } = await import(pathToFileURL(join(output, "server.mjs")).href);
  const server = await listen(createApp({
    getAccountId: async (request) => request.get("cookie")?.replace("account=", "") ?? null,
    issueRecipientSession: async (accountId) => accountId === "member"
      ? { recipientSession: "fixture-session", expiresAt: 1, internal: "not for the browser" } : null,
  }).listen(0, "127.0.0.1"));
  const post = (route, headers) => fetch(`${server}/api/sendify/${route}`, { method: "POST", headers });

  for (const route of ["session", "test"]) {
    assert.equal((await post(route, { cookie: "account=member", origin: "https://other.example" })).status, 403);
    assert.equal((await post(route, { cookie: "account=member" })).status, 403);
    assert.equal((await post(route, { origin })).status, 401);
  }
  assert.equal((await post("session", { origin, cookie: "account=outsider" })).status, 403);
  assert.equal(sends.length, 0);

  const session = await post("session", { origin, cookie: "account=member" });
  assert.equal(session.headers.get("cache-control"), "no-store");
  assert.deepEqual(await session.json(), { recipientSession: "fixture-session", expiresAt: 1 });
  const sent = await post("test", { origin, cookie: "account=member" });
  assert.deepEqual(await sent.json(), { notificationId: "notification-1" });
  assert.deepEqual(sends, [{ key: sendKey, userIds: ["member"] }]);
  console.log("The separate React app built without the send key and displayed the feed, and its server checked the account on each route.");
} finally {
  await browser?.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  rmSync(output, { recursive: true, force: true });
}
