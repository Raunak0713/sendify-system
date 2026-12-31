import { defineConfig } from "@playwright/test"

const browserOrigin = "http://127.0.0.1:4173"
const nextOrigin = "http://127.0.0.1:4174"
const executablePath = process.env.SDK_FIXTURE_CHROMIUM

export default defineConfig({
  testMatch: "feed.spec.mjs",
  projects: [
    { name: "React browser", use: { baseURL: browserOrigin + "/browser/" } },
    { name: "Next App Router", use: { baseURL: nextOrigin } },
  ],
  use: { launchOptions: { executablePath } },
  webServer: [
    { command: "npx --no-install vite preview --host 127.0.0.1 --port 4173 --strictPort", url: browserOrigin + "/browser/" },
    { command: "npx --no-install next start --hostname 127.0.0.1 --port 4174", url: nextOrigin },
  ],
})
