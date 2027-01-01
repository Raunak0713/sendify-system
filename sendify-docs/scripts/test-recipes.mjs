// Runs the auction recipe and its retry helper with an in-memory database and a loopback
// API. Each case reports the domain record and the notification separately.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, collectSources, writeExamples } from "./docs.mjs";

writeExamples([...collectSources().sources.values()]);
const ts = createRequire(join(app, "package.json"))("typescript");

// Compile the recipe's server modules next to the fixture's packages.
mkdirSync(join(app, ".next"), { recursive: true });
const output = mkdtempSync(join(app, ".next/recipes-"));
for (const name of ["sendify", "notifyAuction", "sendWithRetry", "createAuction", "checkSendKey"]) {
  const source = readFileSync(join(app, `lib/${name}.ts`), "utf8")
    .replace('import "server-only";', "")
    .replace(/"@\/lib\/(\w+)"/g, '"./$1.mjs"');
  writeFileSync(join(output, `${name}.mjs`), ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText);
}

let behavior = "accept";
let currentKey = "fixture-key";
let requests = 0;
const stored = new Map();
const api = createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  requests += 1;
  if (behavior === "reject" || req.headers["x-api-key"] !== currentKey) return res.writeHead(401).end("{}");
  if (behavior === "fail") return res.writeHead(503).end("{}");
  const key = req.headers["idempotency-key"];
  if (!stored.has(key)) stored.set(key, { id: `notification-${stored.size + 1}`, ...JSON.parse(text) });
  // The send is stored, but its response never arrives.
  if (behavior === "lose-response" && requests === 1) return req.socket.destroy();
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ success: true, notificationId: stored.get(key).id, delivery: "queued" }));
});

const reportedErrors = [];
const originalError = console.error;
try {
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  Object.assign(process.env, {
    NODE_ENV: "test",
    SENDIFY_API_KEY: "fixture-key",
    SENDIFY_PROJECT_ID: "fixture-project",
    SENDIFY_BASE_URL: `http://127.0.0.1:${api.address().port}`,
    APP_ORIGIN: "https://auctions.example",
  });
  const { createAuction } = await import(pathToFileURL(join(output, "createAuction.mjs")).href);
  console.error = (...args) => reportedErrors.push(args);

  async function run(nextBehavior, users) {
    behavior = nextBehavior;
    requests = 0;
    stored.clear();
    reportedErrors.length = 0;
    const auctions = [];
    const db = {
      auction: { create: async ({ data }) => { const row = { id: "auction 1", ...data }; auctions.push(row); return row; } },
      user: { findMany: async () => users.map((id) => ({ id })) },
    };
    const returned = await createAuction(db, "Lamp", "home");
    assert.equal(returned.id, "auction 1");
    return { auctions: auctions.length, requests, notifications: [...stored.values()], errors: reportedErrors.length };
  }

  const sent = await run("accept", ["user_1", "user_2"]);
  assert.deepEqual([sent.auctions, sent.requests, sent.notifications.length, sent.errors], [1, 1, 1, 0]);
  assert.deepEqual(sent.notifications[0].userIds, ["user_1", "user_2"]);
  assert.equal(sent.notifications[0].buttonUrl, "https://auctions.example/auctions/auction%201");

  const empty = await run("accept", []);
  assert.deepEqual([empty.auctions, empty.requests, empty.notifications.length, empty.errors], [1, 0, 0, 0]);

  const rejected = await run("reject", ["user_1"]);
  assert.deepEqual([rejected.auctions, rejected.requests, rejected.notifications.length, rejected.errors], [1, 1, 0, 1]);

  const lost = await run("lose-response", ["user_1"]);
  assert.deepEqual([lost.auctions, lost.requests, lost.notifications.length, lost.errors], [1, 2, 1, 0]);

  const { checkSendKey } = await import(pathToFileURL(join(output, "checkSendKey.mjs")).href);
  const check = (key) => checkSendKey(key, "fixture-project", "fixture-recipient");
  behavior = "accept";
  assert.deepEqual([await check("fixture-key"), await check("replacement-key")], ["works", "rejected"]);
  currentKey = "replacement-key";
  assert.deepEqual([await check("fixture-key"), await check("replacement-key")], ["rejected", "works"]);
  behavior = "fail";
  await assert.rejects(check("replacement-key"), { code: "SEND_ACCEPTANCE_UNAVAILABLE" });
  console.log("The key check told a working key from a replaced one and reported an unfinished check.");
  console.log("The auction recipe handled a normal, empty, rejected, and uncertain send with one auction each.");
} finally {
  console.error = originalError;
  api.closeAllConnections();
  api.close();
  rmSync(output, { recursive: true, force: true });
}
