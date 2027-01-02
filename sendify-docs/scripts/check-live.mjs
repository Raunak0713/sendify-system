// Reports which guides in this checkout a docs site is not serving yet, and
// any dashboard address in them that does not open.
// Usage: node sendify-docs/scripts/check-live.mjs [origin]
import { join } from "node:path";
import { destinations } from "./destinations.mjs";
import { docs, navigationPages, readSource } from "./docs.mjs";

const origin = new URL(process.argv[2] ?? "https://docs.sendify.100xbuild.com").origin;

// Compare words only, because the site renders links, components, and tables in its own way.
const words = (text) => text.replace(/\]\([^)]*\)/g, "]").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

function expectedLines({ prose, fences }) {
  const text = prose.replace(/^---$[\s\S]*?^---$/m, "")
    .split("\n")
    .filter((line) => !/^\s*(?:import |<|\w+=|\||\/?>)/.test(line));
  return [...text, ...fences.flatMap(({ code }) => code.split("\n"))].map(words).filter((line) => line.length >= 12);
}

const results = await Promise.all(navigationPages().map(async (page) => {
  const response = await fetch(`${origin}/${page}.md`, { signal: AbortSignal.timeout(20_000) })
    .catch((error) => ({ ok: false, status: error.message }));
  if (!response.ok) return `${page}: not served (${response.status})`;
  const served = words(await response.text());
  const missing = expectedLines(readSource(join(docs, `${page}.mdx`))).filter((line) => !served.includes(line));
  return missing.length > 0 ? `${page}: ${missing.length} lines differ, starting with "${missing[0].slice(0, 80)}"` : null;
}));

// A local preview is checked without calling the hosted dashboard.
const targets = new URL(origin).hostname === "localhost" ? [] : [...destinations.keys()];
const unopened = (await Promise.all(targets.map(async (target) => {
  const response = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(20_000) })
    .catch((error) => ({ ok: false, status: error.message }));
  return response.ok ? null : `${target} (${response.status})`;
}))).filter(Boolean);
if (unopened.length > 0) {
  console.error(`The guides link to addresses that do not open:\n${unopened.map((line) => `- ${line}`).join("\n")}`);
  process.exitCode = 1;
}

const behind = results.filter(Boolean);
if (behind.length > 0) {
  console.error(`${origin} does not match this checkout:\n${behind.map((line) => `- ${line}`).join("\n")}`);
  process.exit(1);
}
console.log(`${origin} serves all ${results.length} guides from this checkout.`);
