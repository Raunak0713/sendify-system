import { defineConfig } from "tsup"

export default defineConfig([
  {
    entry: ["src/server.ts"],
    format: ["esm", "cjs"],
    target: "node22",
    dts: true,
    splitting: false,
  },
  {
    entry: ["src/index.ts"],
    format: ["esm", "cjs"],
    target: "es2022",
    dts: true,
    splitting: false,
  },
  {
    entry: ["src/client.ts"],
    format: ["esm", "cjs"],
    target: "es2022",
    dts: true,
    splitting: false,
    banner: { js: '"use client";' },
  },
])
