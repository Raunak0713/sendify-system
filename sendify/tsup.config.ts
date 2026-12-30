import { defineConfig } from "tsup"

export default defineConfig([
  {
    entry: ["src/index.ts", "src/server.ts"],
    format: ["esm", "cjs"],
    dts: true,
    splitting: false,
  },
  {
    entry: ["src/client.ts"],
    format: ["esm", "cjs"],
    dts: true,
    splitting: false,
    banner: { js: '"use client";' },
  },
])
