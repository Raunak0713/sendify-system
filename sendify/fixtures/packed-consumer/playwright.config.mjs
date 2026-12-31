import { defineConfig } from "@playwright/test"

const browserPort = Number(process.env.SDK_FIXTURE_PORT ?? 4173)
const nextPort = browserPort + 1
const browserOrigin = `http://127.0.0.1:${browserPort}`
const nextOrigin = `http://127.0.0.1:${nextPort}`
const executablePath = process.env.SDK_FIXTURE_CHROMIUM
const appRouter = process.env.SDK_FIXTURE_PROFILE === "app-router"

export default defineConfig({
  testMatch: "feed.spec.mjs",
  projects: [
    { name: "React browser", use: { baseURL: browserOrigin + "/browser/" } },
    ...(appRouter ? [{ name: "Next App Router", use: { baseURL: nextOrigin } }] : []),
  ],
  use: { launchOptions: { executablePath } },
  webServer: [
    { command: `npx --no-install vite preview --host 127.0.0.1 --port ${browserPort} --strictPort`, url: browserOrigin + "/browser/" },
    ...(appRouter ? [{ command: `npx --no-install next start --hostname 127.0.0.1 --port ${nextPort}`, url: nextOrigin }] : []),
  ],
})
