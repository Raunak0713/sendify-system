import { defineConfig } from "vite"

export default defineConfig({
  esbuild: { jsx: "automatic" },
  build: { rollupOptions: { input: "browser/index.html" } },
})
