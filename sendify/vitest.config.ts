import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"

export default defineConfig({
  plugins: [react()],
  test: {
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    testTimeout: 20_000,
    // Nothing queued, stubbed, or spied on in one test reaches the next, in any order.
    mockReset: true,
    restoreMocks: true,
    unstubGlobals: true,
    sequence: { shuffle: true },
  },
})
