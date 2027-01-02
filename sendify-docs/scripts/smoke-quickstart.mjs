// Runs the code in the quickstart against the compiled relay and loopback stand-ins
// for Clerk, Convex, and the Sendify API, then follows the page's checkpoints in Chrome.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { app, collectSources, docs, exampleAccounts, writeAuctionFixture, writeExamples } from "./docs.mjs";

const { chromium } = createRequire(join(app, "package.json"))("playwright-core");
const relayEntry = join(docs, "../sendify-socket/dist/server.js");
if (!existsSync(relayEntry)) throw new Error("Build the relay first. See README.md.");

writeExamples([...collectSources().sources.values()]);
// No Prisma client is generated here.
writeAuctionFixture();

// Mounts the theme guide's component with the quickstart's own session route.
mkdirSync(join(app, "app/themed"), { recursive: true });
writeFileSync(join(app, "app/themed/page.tsx"), `"use client";
import { useState } from "react";
import { ThemedFeed } from "@/components/themed-feed";

const getRecipientSession = async () => (await fetch("/api/sendify/session", { method: "POST" })).json();

export default function Page() {
  const [renders, setRenders] = useState(0);
  return (
    <>
      <ThemedFeed projectId="fixture-project" userId="fixture-recipient" getRecipientSession={getRecipientSession}
        baseUrl={process.env.NEXT_PUBLIC_FIXTURE_API!} socketUrl={process.env.NEXT_PUBLIC_FIXTURE_RELAY!} />
      <button onClick={() => setRenders(renders + 1)}>Render again ({renders})</button>
    </>
  );
}
`);

const clerkHost = "clerk.docs.invalid";
const recipientId = "fixture-recipient";
const projectId = "fixture-project";
const apiKey = "fixture-send-key";
const publisherToken = "fixture-publisher-token-for-docs-only";
const convexToken = "fixture-convex-token";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function clerkSession() {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "RS256", typ: "JWT", kid: "fixture" })}.${encode({
    iss: `https://${clerkHost}`, sub: recipientId, sid: "sess_fixture", iat: now - 5, nbf: now - 5, exp: now + 600,
  })}`;
  return `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
}

const sessions = new Map();
const notifications = [];
let rejectSends = false;
let relayOrigin;
let appOrigin;
const providers = createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const cors = req.headers.origin === appOrigin
    ? { "Access-Control-Allow-Origin": appOrigin, "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "POST" }
    : {};
  const respond = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", ...cors });
    res.end(JSON.stringify(body));
  };
  const path = new URL(req.url, "http://localhost").pathname;
  if (req.method === "OPTIONS") return respond(200, {});
  if (path === "/v1/jwks") {
    return respond(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "fixture", alg: "RS256", use: "sig" }] });
  }
  if (path === "/v1/sessions/sess_fixture/tokens/convex") return respond(200, { object: "token", jwt: convexToken });
  if (path === "/api/mutation") {
    const { path: name, args: [input] } = JSON.parse(text);
    assert.equal(name, "recipientSession:createRecipientSession");
    assert.equal(req.headers.authorization, `Bearer ${convexToken}`);
    const expiresAt = Date.now() + 3_600_000;
    sessions.set(input.tokenDigest, { projectId: input.projectId, developerUserId: input.developerUserId, expiresAt });
    return respond(200, { status: "success", value: expiresAt });
  }
  const session = (token) => sessions.get(createHash("sha256").update(token).digest("hex")) ?? null;
  if (path === "/api/action") {
    const { path: name, args } = JSON.parse(text);
    return respond(200, {
      status: "success",
      value: name === "outbox:authorizePublication" ? args.publisherToken === publisherToken : session(args.recipientSessionToken),
    });
  }
  if (path === "/api/v1/get-notifications") {
    const scope = session((req.headers.authorization ?? "").replace("Bearer ", ""));
    if (!scope) return respond(401, {});
    return respond(200, { success: true, notifications: notifications.filter(({ userIds }) => userIds.includes(scope.developerUserId)), nextCursor: null });
  }
  if (path === "/api/v1/send-notifications") {
    if (req.headers["x-api-key"] !== apiKey || req.headers["x-project-id"] !== projectId) return respond(401, {});
    if (rejectSends) return respond(400, {});
    const { userIds, content } = JSON.parse(text);
    const id = `fixture-${notifications.length + 1}`;
    notifications.unshift({ _id: id, _creationTime: Date.now(), userIds, content });
    respond(200, { success: true, notificationId: id, delivery: "queued" });
    await fetch(`${relayOrigin}/send-notification`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${publisherToken}` },
      body: JSON.stringify({ schemaVersion: 1, outboxId: id, attempt: 1, projectId, notificationId: id, userIds, content, timestamp: Date.now() }),
    }).catch(() => {});
    return;
  }
  respond(404, {});
});

async function reservePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}
const children = new Set();
function start(args, options) {
  // A separate process group lets the cleanup stop Next's own child processes too.
  const child = spawn(process.execPath, args, { ...options, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { child.output += chunk; });
  children.add(child);
  return child;
}
async function stop(child) {
  children.delete(child);
  if (child.exitCode !== null || child.signalCode !== null) return;
  process.kill(-child.pid, "SIGTERM");
  await once(child, "close");
}
async function waitFor(url, child) {
  for (const deadline = Date.now() + 30_000; ;) {
    try {
      return await fetch(url);
    } catch (error) {
      if (Date.now() > deadline || child.exitCode !== null) throw new Error(`${url} did not start:\n${child.output}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

let browser;
let next;
try {
  providers.listen(0, "127.0.0.1");
  await once(providers, "listening");
  const providerOrigin = `http://127.0.0.1:${providers.address().port}`;
  const [appPort, relayPort] = [await reservePort(), await reservePort()];
  appOrigin = `http://localhost:${appPort}`;
  relayOrigin = `http://127.0.0.1:${relayPort}`;
  const startRelay = async () => {
    const relay = start([relayEntry], {
      cwd: app,
      env: { PATH: process.env.PATH, NODE_ENV: "development", CONVEX_URL: providerOrigin, SOCKET_PUBLISHER_TOKEN: publisherToken, FRONTEND_URL: appOrigin, PORT: String(relayPort) },
    });
    assert.equal((await waitFor(`${relayOrigin}/readyz`, relay)).status, 200);
    return relay;
  };
  let relay = await startRelay();

  next = start([join(app, "node_modules/next/dist/bin/next"), "dev", "--hostname", "localhost", "--port", String(appPort)], {
    cwd: app,
    env: {
      ...process.env,
      NODE_ENV: "development",
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from(`${clerkHost}$`).toString("base64")}`,
      CLERK_SECRET_KEY: "sk_test_fixture-only",
      CLERK_API_URL: providerOrigin,
      SENDIFY_API_KEY: apiKey,
      SENDIFY_PROJECT_ID: projectId,
      SENDIFY_TEST_RECIPIENT_ID: recipientId,
      SENDIFY_CONVEX_URL: providerOrigin,
      SENDIFY_BASE_URL: providerOrigin,
      SENDIFY_SOCKET_URL: relayOrigin,
      NEXT_PUBLIC_FIXTURE_API: providerOrigin,
      NEXT_PUBLIC_FIXTURE_RELAY: relayOrigin,
    },
  });
  await waitFor(appOrigin, next);

  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  const context = await browser.newContext();
  context.setDefaultTimeout(20_000);
  const page = await context.newPage();
  const leaks = [];
  const declared = new Set([appOrigin, providerOrigin, relayOrigin]);
  await page.route("**/*", (route) => {
    const request = route.request();
    const { origin, protocol } = new URL(request.url());
    if (JSON.stringify([request.url(), request.headers(), request.postData()]).includes(apiKey)) leaks.push(request.url());
    return declared.has(origin) || !protocol.startsWith("http") ? route.continue() : route.abort();
  });

  await context.addCookies([
    { name: "__clerk_db_jwt", value: "fixture", url: appOrigin },
    { name: "__client_uat", value: "0", url: appOrigin },
  ]);
  await page.goto(`${appOrigin}/testing`);
  await page.getByText("Sign in as the configured fixture account.").waitFor();
  const deniedSend = await context.request.post(`${appOrigin}/api/sendify/test`, { headers: { Origin: appOrigin } });
  assert.equal(deniedSend.status(), 403);
  assert.equal(notifications.length, 0, "A signed-out visitor reached the send API");

  await context.addCookies([
    { name: "__session", value: clerkSession(), url: appOrigin },
    { name: "__client_uat", value: String(Math.floor(Date.now() / 1000) - 10), url: appOrigin },
  ]);
  await page.goto(`${appOrigin}/testing`);
  const bell = page.getByRole("button", { name: /^Notifications \(/ });
  const panel = page.getByRole("dialog");
  const message = panel.getByText("This is a Sendify test notification.");
  await bell.click();
  await panel.getByText("Live updates on").waitFor();
  assert.equal(await message.count(), 0);

  const send = page.getByRole("button", { name: "Send test notification" });
  await send.click();
  await page.getByText(/^Test accepted \(fixture-1\)/).waitFor();
  // Selecting the send button closes the panel, so the bell's count shows the live arrival.
  await page.getByRole("button", { name: "Notifications (1 notification)" }).click();
  await message.waitFor();

  await page.reload();
  await bell.click();
  await message.waitFor();
  assert.equal(await message.count(), 1);

  // The recovery checks from the testing and self-hosting pages.
  await panel.getByText("Live updates on").waitFor();
  await stop(relay);
  await panel.getByText("Live updates temporarily offline").waitFor();
  await send.click();
  await page.getByText(/^Test accepted \(fixture-2\)/).waitFor();
  relay = await startRelay();
  await bell.click();
  await panel.getByText("Live updates on").waitFor({ timeout: 30_000 });
  await message.nth(1).waitFor();
  assert.equal(await message.count(), 2);

  // The auction guide's route, called the way a page would.
  const postAuction = async (body, headers = { origin: appOrigin, "x-fixture-seller": "fixture-seller" }) => {
    const response = await fetch(`${appOrigin}/api/auctions`, { method: "POST", headers, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const lamp = { title: "Lamp", category: "home" };
  assert.equal((await postAuction(lamp, { origin: appOrigin })).status, 401);
  assert.equal((await postAuction(lamp, { origin: "https://other.example", "x-fixture-seller": "fixture-seller" })).status, 403);
  assert.equal((await postAuction({ title: " ", category: "home" })).status, 400);
  assert.deepEqual(await postAuction({ title: "Boat", category: "boats" }), { status: 201, body: { auction: { id: "auction-1", title: "Boat", category: "boats" } } });
  assert.equal(notifications.length, 2, "An auction without followers sent a notification");
  assert.deepEqual(await postAuction(lamp), { status: 201, body: { auction: { id: "auction-2", ...lamp } } });
  assert.deepEqual(notifications[0].userIds, exampleAccounts.filter(({ interests }) => interests.includes("home")).map(({ id }) => id));
  const auctionNotification = notifications.shift();
  assert.equal(auctionNotification.content, "A new auction just went live!");

  rejectSends = true;
  await send.click();
  await page.getByText("The test notification could not be sent.").waitFor();
  assert.equal(notifications.length, 2);

  // The theme guide: both starting themes, a keyboard switch, and a stable rerender.
  const pageErrors = [];
  page.on("console", (entry) => { if (entry.type() === "error") pageErrors.push(entry.text()); });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const bellColor = () => bell.evaluate((element) => element.style.background + element.style.color);
  const colors = {};
  for (const [colorScheme, other] of [["dark", "light"], ["light", "dark"]]) {
    await page.emulateMedia({ colorScheme });
    await page.goto(`${appOrigin}/themed`);
    const toggle = page.getByRole("button", { name: `Use ${other} theme` });
    await toggle.waitFor();
    await page.getByRole("button", { name: "Notifications (2 notifications)" }).waitFor();
    colors[colorScheme] = await bellColor();
    await toggle.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: `Use ${colorScheme} theme` }).waitFor();
    await page.getByRole("button", { name: /^Render again/ }).click();
    await page.getByRole("button", { name: "Render again (1)" }).waitFor();
    await page.getByRole("button", { name: `Use ${colorScheme} theme` }).waitFor();
    colors[`${colorScheme} to ${other}`] = await bellColor();
  }
  assert.notEqual(colors.dark, colors.light);
  assert.equal(colors["dark to light"], colors.light);
  assert.equal(colors["light to dark"], colors.dark);
  assert.deepEqual(pageErrors.filter((message) => /hydrat|did not match/i.test(message)), [], "The theme example failed to hydrate");

  const refused = await fetch(`${relayOrigin}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: "https://not-allowed.example" } });
  assert.notEqual(refused.headers.get("access-control-allow-origin"), "https://not-allowed.example");
  assert.deepEqual(leaks, [], "The send key reached the browser");
  console.log("The quickstart signed in, sent, displayed, and recovered a notification in Chrome, and the auction route notified its followers.");
} catch (error) {
  if (next) console.error(next.output);
  throw error;
} finally {
  await browser?.close();
  await Promise.all([...children].map(stop));
  providers.closeAllConnections();
  providers.close();
}
