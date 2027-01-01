import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const require = createRequire(import.meta.url)
const demo = (directory: string) => fileURLToPath(new URL(`../sendify-test/${directory}`, import.meta.url))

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
      "@/app": demo("app"),
      "@/components": demo("components"),
      "@/convex": demo("convex"),
      "@/lib": demo("lib"),
      "next/link": require.resolve("next/link"),
      "next/navigation": require.resolve("next/navigation"),
      "@clerk/clerk-react": require.resolve("@clerk/clerk-react"),
      "@clerk/nextjs/server": require.resolve("@clerk/nextjs/server"),
      "convex/react": require.resolve("convex/react"),
      "convex/nextjs": require.resolve("convex/nextjs"),
      "convex/values": require.resolve("convex/values"),
    },
  },
})
