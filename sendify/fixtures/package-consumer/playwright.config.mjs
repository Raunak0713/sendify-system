import { defineConfig } from "@playwright/test"

const target = process.env.SDK_CONSUMER_TARGET
const port = Number(process.env.SDK_CONSUMER_PORT ?? 4173)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid SDK_CONSUMER_PORT")
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testMatch: "feed.spec.mjs",
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.SDK_CHROMIUM_EXECUTABLE_PATH },
  },
  webServer: { command: `npm run start:${target} -- --port ${port}`, url: baseURL },
})
