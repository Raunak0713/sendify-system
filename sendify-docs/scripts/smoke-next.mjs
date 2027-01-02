// Builds the Next.js examples for production, then confirms that the feed renders
// from its client component and that the sender stays in server code.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { app, collectSources, writeAuctionFixture, writeExamples } from "./docs.mjs";

writeExamples([...collectSources().sources.values()]);
// No Prisma client is generated here.
writeAuctionFixture();
// The guides leave the reader's own page open, so mount their inbox on one that needs no account.
mkdirSync(join(app, "app/feed"), { recursive: true });
writeFileSync(join(app, "app/feed/page.tsx"), `import { Inbox } from "@/components/inbox";
export default function Page() { return <Inbox projectId="fixture-project" recipientId="fixture-recipient" />; }
`);

const sendKey = "fixture-send-key-for-next-guide";
const next = join(app, "node_modules/next/dist/bin/next");
const env = {
  ...process.env,
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("clerk.docs.invalid$").toString("base64")}`,
  CLERK_SECRET_KEY: "sk_test_fixture-only",
  SENDIFY_API_KEY: sendKey,
  SENDIFY_PROJECT_ID: "fixture-project",
};
const build = spawnSync(process.execPath, [next, "build"], { cwd: app, encoding: "utf8", env });
assert.equal(build.status, 0, build.stdout + build.stderr);

const read = (directory) => readdirSync(join(app, ".next", directory), { recursive: true })
  .filter((file) => file.endsWith(".js"))
  .map((file) => readFileSync(join(app, ".next", directory, file), "utf8")).join("\n");
const [browser, server] = [read("static"), read("server/app")];
// The sender names its missing setting, which identifies its module in a bundle.
const sender = "Set SENDIFY_API_KEY in the server environment.";
assert.ok(server.includes(sender), "The server build is missing the sender");
assert.ok(!browser.includes(sender), "The browser build contains the sender");
assert.ok(!browser.includes(sendKey), "The browser build contains the send key");
assert.ok(browser.includes("new-notification"), "The browser build is missing the feed");

// Next.js needs its real port at startup to route requests through the middleware.
const reserved = createServer().listen(0, "localhost");
await once(reserved, "listening");
const { port } = reserved.address();
reserved.close();
await once(reserved, "close");
const site = spawn(process.execPath, [next, "start", "--hostname", "localhost", "--port", String(port)], { cwd: app, env, stdio: ["ignore", "pipe", "inherit"] });
const closed = once(site, "close");
try {
  let output = "";
  await new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error(`Next.js did not start:\n${output}`)), 20_000).unref();
    site.stdout.setEncoding("utf8").on("data", (chunk) => {
      output += chunk;
      if (output.includes("Ready")) resolve();
    });
  });
  // These cookies mark a signed-out browser, so Clerk doesn't send it to its own site first.
  const response = await fetch(`http://localhost:${port}/feed`, {
    headers: { Cookie: "__clerk_db_jwt=fixture; __client_uat=0" }, redirect: "manual", signal: AbortSignal.timeout(20_000),
  });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /aria-label="Notifications/, "The feed did not render");
} finally {
  site.kill();
  await closed;
}
console.log("The Next.js examples built, rendered the feed, and kept the sender on the server.");
