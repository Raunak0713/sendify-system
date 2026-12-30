import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const require = createRequire(import.meta.url)

export default defineConfig({
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    server: { deps: { inline: [/@radix-ui/, /@floating-ui/] } },
    include: ["demo-tests/**/*.test.{ts,tsx}"],
  },
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@/convex": fileURLToPath(new URL("../sendify-test/convex", import.meta.url)),
      "@clerk/clerk-react": require.resolve("@clerk/clerk-react"),
      "@clerk/nextjs/server": require.resolve("@clerk/nextjs/server"),
      "convex/react": require.resolve("convex/react"),
      "convex/nextjs": require.resolve("convex/nextjs"),
      "convex/values": require.resolve("convex/values"),
    },
  },
})
