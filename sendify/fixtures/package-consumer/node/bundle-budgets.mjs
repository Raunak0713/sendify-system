import { gzipSync } from "node:zlib"
import { build } from "vite"

// The host already supplies React. Include the feed's animation, icon, and transport code.
const reactHost = /^(react|react-dom)(\/|$)/
const budgets = [
  // Covers cancellation, response validation, and the structured sender error contract.
  { name: "sender", entry: "sendify/server", symbol: "Sendify", maxGzipBytes: 2_250 },
  { name: "feed", entry: "sendify/client", symbol: "NotificationFeed", maxGzipBytes: 70_000 },
]

for (const { name, entry, symbol, maxGzipBytes } of budgets) {
  const fixtureId = "virtual:installed-sdk-entry"
  const result = await build({
    configFile: false,
    build: {
      target: "es2022",
      minify: "esbuild",
      write: false,
      emptyOutDir: false,
      rollupOptions: {
        input: fixtureId,
        preserveEntrySignatures: "strict",
        onwarn(warning, warn) {
          // This client bundle only measures size. Next.js validates the directive separately.
          if (warning.code !== "MODULE_LEVEL_DIRECTIVE" || !warning.message.includes('"use client"')) warn(warning)
        },
        external: name === "feed" ? reactHost : [],
        output: { format: "es", inlineDynamicImports: true },
      },
    },
    plugins: [{
      name: "installed-sdk-entry",
      resolveId(id) {
        if (id === fixtureId) return `\0${id}`
      },
      load(id) {
        if (id === `\0${fixtureId}`) return `export { ${symbol} } from "${entry}"`
      },
    }],
  })

  const bytes = result.output.reduce((total, file) => {
    return total + gzipSync(file.type === "chunk" ? file.code : file.source).length
  }, 0)
  console.log(`SDK ${name} bundle: ${bytes} gzip bytes (budget ${maxGzipBytes})`)
  if (bytes > maxGzipBytes) throw new Error(`SDK ${name} bundle exceeds its gzip budget by ${bytes - maxGzipBytes} bytes`)
}
