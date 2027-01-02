// Runs the built app against its own sandbox and opens it in Chrome. Neither the server nor
// the browser may contact anything except those two.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { projectId, sendKey } from "../sandbox/config.mjs";
import { startSandbox } from "../sandbox/server.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

async function reservePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

/** Registers its own cleanup, which also checks for contact with an undeclared destination. */
export async function openExample(context, { sandboxRunning = true } = {}) {
  const [appPort, sandboxPort] = [await reservePort(), await reservePort()];
  const origin = `http://localhost:${appPort}`;
  const sandboxOrigin = `http://127.0.0.1:${sandboxPort}`;
  const temporary = mkdtempSync(join(tmpdir(), "example-app-"));
  const blockedLog = join(temporary, "blocked.log");
  writeFileSync(blockedLog, "");

  let sandbox;
  const startServices = async () => { sandbox = await startSandbox({ port: sandboxPort, allowOrigin: origin }); };
  const stopServices = async () => {
    await sandbox?.close();
    sandbox = undefined;
  };
  if (sandboxRunning) await startServices();

  const server = spawn(process.execPath, [
    "--require", join(root, "tests/block-external-connections.cjs"),
    createRequire(import.meta.url).resolve("next/dist/bin/next"), "start", "--hostname", "localhost", "--port", String(appPort),
  ], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: temporary, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", SENDIFY_SANDBOX_URL: sandboxOrigin, SMOKE_BLOCKED_LOG: blockedLog },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [server.stdout, server.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
  const closed = once(server, "close");
  let browser;
  const undeclared = new Set();
  const leaks = [];
  context.after(async () => {
    await browser?.close();
    server.kill("SIGTERM");
    await closed;
    await stopServices();
    const blocked = readFileSync(blockedLog, "utf8");
    rmSync(temporary, { recursive: true, force: true });
    assert.equal(blocked, "", "The server contacted another computer");
    assert.deepEqual([...undeclared], [], "The browser contacted another computer");
    assert.deepEqual(leaks, [], "The send key reached the browser");
  });

  for (const deadline = Date.now() + 20_000; !output.includes("Ready"); await new Promise((resolve) => setTimeout(resolve, 50))) {
    if (server.exitCode !== null || Date.now() > deadline) throw new Error(`The built app did not start:\n${output}`);
  }

  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });

  /** Opens the page as a new visitor. */
  async function visit(options) {
    const visitor = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...options });
    visitor.setDefaultTimeout(15_000);
    const page = await visitor.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("websocket", (socket) => { if (!socket.url().startsWith(sandboxOrigin.replace("http", "ws"))) undeclared.add(socket.url()); });
    page.on("response", async (response) => {
      if (response.url().startsWith(origin) && (await response.text().catch(() => "")).includes(sendKey)) leaks.push(response.url());
    });
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if ([origin, sandboxOrigin].includes(url.origin) || !url.protocol.startsWith("http")) return route.continue();
      undeclared.add(url.origin);
      return route.abort();
    });
    // The feed asks for a session once React has taken over. An earlier click would be lost.
    const ready = (load) => Promise.all([page.waitForRequest(`${origin}/api/session`), load()]);
    await ready(() => page.goto(origin));
    return {
      page,
      reload: () => ready(() => page.reload()),
      errors,
      bell: page.getByRole("button", { name: /^Notifications/ }),
      panel: page.getByRole("dialog", { name: "Notifications" }),
      message: page.getByLabel("Message"),
      send: page.getByRole("button", { name: /^Send/ }),
      result: page.locator("#send-result"),
    };
  }

  /** Sends from outside the browser, as another part of a customer's server would. */
  async function deliver(userId, content) {
    const response = await fetch(`${sandboxOrigin}/api/v1/send-notifications`, {
      method: "POST",
      headers: { "x-api-key": sendKey, "x-project-id": projectId },
      body: JSON.stringify({ userIds: [userId], content }),
    });
    assert.equal(response.status, 200);
  }

  return { origin, sandboxOrigin, visit, deliver, startServices, stopServices, counts: () => sandbox.counts() };
}
