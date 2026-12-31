import { defineConfig } from "@playwright/test"

const target = process.env.SDK_CONSUMER_TARGET
const baseURL = "http://127.0.0.1:4173"

export default defineConfig({
  testMatch: "feed.spec.mjs",
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.SDK_CHROMIUM_EXECUTABLE_PATH },
  },
  webServer: { command: `npm run start:${target}`, url: baseURL },
})
