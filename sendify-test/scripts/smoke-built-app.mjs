// Builds the demo with fixture settings, starts the production server, and checks
// routing, hydration, and an authenticated send and read. Clerk and Convex are
// replaced by loopback stand-ins, and any other destination fails the check.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("../", import.meta.url));
const nextBin = join(root, "node_modules/next/dist/bin/next");
const clerkHost = "clerk.demo.invalid";
const ownerId = "fixture-owner";
const projectId = "fixture-project";
const convexToken = "fixture-convex-token";
const temporary = mkdtempSync(join(tmpdir(), "demo-smoke-"));
const blockedLog = join(temporary, "blocked.log");
writeFileSync(blockedLog, "");

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function sessionToken() {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encode({ alg: "RS256", typ: "JWT", kid: "fixture" })}.${encode({
    iss: `https://${clerkHost}`, sub: ownerId, sid: "sess_fixture", iat: now - 5, nbf: now - 5, exp: now + 300,
  })}`;
  return `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
}

// One loopback server stands in for Clerk's backend API and the Convex HTTP API.
const notifications = [];
const providerCalls = [];
const providers = createServer(async (req, res) => {
  let text = "";
  for await (const chunk of req) text += chunk;
  const respond = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.url === "/v1/jwks") {
    return respond(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "fixture", alg: "RS256", use: "sig" }] });
  }
  if (req.url === "/v1/sessions/sess_fixture/tokens/convex") {
    providerCalls.push("clerk:token");
    return respond(200, { object: "token", jwt: convexToken });
  }
  if (req.url !== "/api/mutation" && req.url !== "/api/query") return respond(404, {});

  const { path, args: [input] } = JSON.parse(text);
  providerCalls.push(`convex:${path}`);
  if (req.headers.authorization !== `Bearer ${convexToken}`) {
    return respond(200, { status: "error", errorMessage: "Unauthorized", errorData: "Unauthorized" });
  }
  if (path === "notification:createNotifications") {
    notifications.unshift({ _id: `fixture-${notifications.length + 1}`, _creationTime: Date.now(), ...input });
    return respond(200, { status: "success", value: { notificationId: notifications[0]._id } });
  }
  if (path === "member:getNotifications") {
    return respond(200, { status: "success", value: { notifications, nextCursor: null } });
  }
  return respond(404, {});
});

async function run(stage, args, env) {
  const child = spawn(process.execPath, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
  const [code] = await once(child, "close");
  if (code !== 0) throw new Error(`${stage} failed:\n${output}`);
}

let server;
let browser;
let serverOutput = "";
try {
  providers.listen(0, "127.0.0.1");
  await once(providers, "listening");
  const providerOrigin = `http://127.0.0.1:${providers.address().port}`;
  const reserved = createServer().listen(0, "127.0.0.1");
  await once(reserved, "listening");
  const { port } = reserved.address();
  reserved.close();
  await once(reserved, "close");
  const appOrigin = `http://localhost:${port}`;

  // Process variables take precedence over a developer's .env.local.
  const env = {
    ...process.env,
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_CONVEX_URL: providerOrigin,
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from(`${clerkHost}$`).toString("base64")}`,
    NEXT_PUBLIC_CLERK_SIGN_IN_URL: "/sign-in",
    NEXT_PUBLIC_CLERK_SIGN_UP_URL: "/sign-up",
    CLERK_SECRET_KEY: "sk_test_fixture-only",
    CLERK_API_URL: providerOrigin,
    NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED: "1",
    DEMO_FEED_PROJECT_ID: projectId,
    DEMO_FEED_SAMPLE_RECIPIENT_ID: ownerId,
  };
  // next/font fetches Google Fonts at build time. The running app is held to loopback.
  await run("The production build", [nextBin, "build"], env);

  server = spawn(process.execPath, [
    "--require", join(root, "scripts/block-external-connections.cjs"), nextBin, "start", "--hostname", "localhost", "--port", String(port),
  ], { cwd: root, env: { ...env, SMOKE_BLOCKED_LOG: blockedLog }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [server.stdout, server.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { serverOutput += chunk; });

  const deadline = Date.now() + 20_000;
  let home;
  while (!home) {
    try {
      home = await fetch(appOrigin);
    } catch (error) {
      if (Date.now() > deadline || server.exitCode !== null) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.equal(home.status, 200, "The home page did not render");
  const scripts = [...(await home.text()).matchAll(/<script[^>]+src="(\/_next\/[^"]+)"/g)].map(([, source]) => source);
  assert.ok(scripts.length > 0, "The home page references no browser bundles");
  for (const source of scripts) {
    assert.equal((await fetch(new URL(source, appOrigin))).status, 200, `Missing browser bundle ${source}`);
  }

  const onboarding = await fetch(`${appOrigin}/onboarding`, { redirect: "manual" });
  assert.equal(onboarding.status, 307, "Signed-out onboarding did not redirect");
  const signIn = new URL(onboarding.headers.get("location"), appOrigin);
  assert.equal(signIn.pathname, "/sign-in");
  assert.equal(signIn.searchParams.get("redirect_url"), `${appOrigin}/onboarding`);

  const post = async (path, body, signedIn = true) => {
    const response = await fetch(`${appOrigin}/api/v1/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(signedIn ? { Authorization: `Bearer ${sessionToken()}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  for (const path of ["send-notifications", "get-notifications", "delete-notifications"]) {
    assert.equal((await post(path, { projectId }, false)).status, 401, `Signed-out ${path} was not refused`);
  }
  assert.deepEqual(providerCalls, [], "A signed-out request reached a provider");

  const sent = await post("send-notifications", { projectId, userIds: [ownerId], content: "Smoke notification", idempotencyKey: "smoke-1" });
  assert.deepEqual(sent, { status: 200, body: { success: true, notificationId: "fixture-1" } });
  const history = await post("get-notifications", { projectId });
  assert.equal(history.status, 200);
  assert.deepEqual(history.body.notifications.map(({ _id, content }) => ({ _id, content })), [{ _id: "fixture-1", content: "Smoke notification" }]);
  assert.deepEqual(providerCalls, [
    "clerk:token", "convex:notification:createNotifications", "clerk:token", "convex:member:getNotifications",
  ]);

  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  const context = await browser.newContext();
  // Mark the fixture browser as signed out, so Clerk does not redirect it to the hosted instance.
  await context.addCookies([
    { name: "__clerk_db_jwt", value: "fixture", url: appOrigin },
    { name: "__client_uat", value: "0", url: appOrigin },
  ]);
  const page = await context.newPage();
  const errors = [];
  const destinations = new Set();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("websocket", (socket) => destinations.add(new URL(socket.url()).host));
  await page.route("**/*", (route) => {
    const { protocol, host, origin } = new URL(route.request().url());
    if (protocol.startsWith("http")) destinations.add(host);
    return origin === appOrigin || origin === providerOrigin || !protocol.startsWith("http") ? route.continue() : route.abort();
  });
  assert.equal((await page.goto(appOrigin))?.status(), 200);
  // Only hydrated client code can open the subscription and report that its backend is unreachable.
  await page.getByText(/^Offline\./).waitFor({ timeout: 20_000 });
  await page.reload();
  await page.getByText(/^Offline\./).waitFor({ timeout: 20_000 });
  assert.deepEqual(errors.filter((message) => /hydrat|minified react error/i.test(message)), [], "The page failed to hydrate");

  const declared = new Set([new URL(appOrigin).host, new URL(providerOrigin).host, clerkHost]);
  assert.deepEqual([...destinations].filter((host) => !declared.has(host)), [], "The browser contacted an undeclared destination");
  assert.ok(destinations.has(new URL(providerOrigin).host), "The browser never contacted the declared Convex fixture");
  assert.equal(readFileSync(blockedLog, "utf8"), "", "The server tried to leave this machine");
  console.log("The built demo routed, hydrated, sent, and read using only fixture destinations.");
} catch (error) {
  if (serverOutput) console.error(serverOutput);
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await once(server, "close");
  }
  providers.closeAllConnections();
  providers.close();
  rmSync(temporary, { recursive: true, force: true });
}
