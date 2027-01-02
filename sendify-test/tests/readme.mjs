// Follows the README's steps: starts the development command, sends a notification, reads it, and stops.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const [port, sandbox] = [process.env.PORT ?? "3000", process.env.SENDIFY_SANDBOX_URL ?? "http://127.0.0.1:4010"];
const dev = spawn(process.execPath, ["scripts/dev.mjs"], { cwd: fileURLToPath(new URL("../", import.meta.url)), stdio: ["ignore", "pipe", "inherit"] });
const closed = once(dev, "close");
let browser;
try {
  await new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error("npm run dev didn't start")), 30_000).unref();
    closed.then(() => reject(new Error("npm run dev stopped early")));
    dev.stdout.setEncoding("utf8").on("data", (chunk) => {
      process.stdout.write(chunk);
      if (chunk.includes("Ready")) resolve();
    });
  });
  const executablePath = process.env.SDK_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
  const page = await browser.newPage();
  await page.goto(`http://localhost:${port}`);
  await page.getByRole("button", { name: "Notifications (0 notifications)" }).waitFor();
  await page.getByRole("button", { name: "Send notification" }).click();
  await page.getByText("Sent. Open the bell to read it.").waitFor();
  await page.getByRole("button", { name: "Notifications (1 notification)" }).click();
  const feed = page.getByRole("dialog", { name: "Notifications" });
  await feed.getByText("Live updates on").waitFor();
  await feed.getByText("Your order has shipped.").waitFor();
} finally {
  await browser?.close();
  dev.kill("SIGINT");
  await closed;
}
await assert.rejects(fetch(sandbox), "The sandbox kept running");
await assert.rejects(fetch(`http://localhost:${port}`), "The app kept running");
console.log("The README's steps sent and showed a notification, then stopped cleanly.");
