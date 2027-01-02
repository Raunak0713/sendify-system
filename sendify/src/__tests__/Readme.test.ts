// @vitest-environment node
import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
// @ts-expect-error The script has no type declarations.
import { profiles } from "../../scripts/consumer-profiles.mjs"

const json = (path: string) => JSON.parse(readFileSync(path, "utf8"))
const readme: string = readFileSync("README.md", "utf8").replace(/\\\|/g, "|")
const manifest = json("package.json")
const fixture = json("fixtures/package-consumer/package.json")

it("installs the peer versions that the consumer fixture is tested with", () => {
  const commands = Array.from(readme.matchAll(/^npm install \S+ framer-motion@(\S+) lucide-react@(\S+)$/gm))
  expect(commands).toHaveLength(2)
  for (const [, motion, icons] of commands) {
    expect(fixture.dependencies["framer-motion"].split(".")[0]).toBe(motion)
    expect(fixture.dependencies["lucide-react"]).toBe(icons)
  }
  expect(readme).not.toMatch(/npm install sendify\s*$/m)
})

it("states the supported ranges, entry points, and tested combinations", () => {
  const ranges = { ...manifest.peerDependencies, "Node.js": manifest.engines.node }
  for (const [name, range] of Object.entries(ranges)) {
    const row = readme.split("\n").find((line) => line.startsWith("| ") && line.includes(name) && line.includes(`\`${range}\``))
    expect(row, `${name} ${range}`).toBeDefined()
  }
  for (const entry of Object.keys(manifest.exports).filter((name) => name !== "./package.json")) {
    expect(readme).toContain(`| \`${entry.replace(".", "sendify")}\` |`)
  }
  for (const [name, { react, motion }] of Object.entries<{ react: string; motion: string }>(profiles)) {
    expect(readme).toContain(`| \`${name}\` | ${react} | ${motion} |`)
  }
})
