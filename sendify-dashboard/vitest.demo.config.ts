import { createRequire } from "node:module"
import { defineConfig } from "vitest/config"

const require = createRequire(import.meta.url)

export default defineConfig({
  test: {
    environment: "node",
    include: ["demo-tests/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@clerk/nextjs/server": require.resolve("@clerk/nextjs/server"),
      "convex/nextjs": require.resolve("convex/nextjs"),
      "convex/values": require.resolve("convex/values"),
    },
  },
})
