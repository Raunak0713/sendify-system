// Reports which guides in this checkout a docs site is not serving yet, and
// any dashboard address in them that does not open.
// With --without, it also reports text that only the named commit or tag has, such as a release
// that was rolled back.
// Usage: node sendify-docs/scripts/check-live.mjs [origin] [--without <commit or tag>]
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { destinations } from "./destinations.mjs";
import { docs, navigationPages, readSource } from "./docs.mjs";

const { positionals, values: { without } } = parseArgs({ allowPositionals: true, options: { without: { type: "string" } } });
const origin = new URL(positionals[0] ?? "https://docs.sendify.100xbuild.com").origin;

// Compare words only, because the site renders links, components, and tables in its own way.
const words = (text) => text.replace(/\]\([^)]*\)/g, "]").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

function expectedLines({ prose, fences }) {
  const text = prose.replace(/^---$[\s\S]*?^---$/m, "")
    .split("\n")
    .filter((line) => !/^\s*(?:import |<|\w+=|\||\/?>)/.test(line));
  return [...text, ...fences.flatMap(({ code }) => code.split("\n"))].map(words).filter((line) => line.length >= 12);
}

/** Lines of each page in another commit that this checkout doesn't have. */
function linesOnlyIn(commit) {
  const directory = mkdtempSync(join(tmpdir(), "sendify-docs-without-"));
  try {
    const archive = execFileSync("git", ["archive", `${commit}:sendify-docs`], { cwd: join(docs, ".."), maxBuffer: 256 * 1024 * 1024 });
    execFileSync("tar", ["-xf", "-", "-C", directory], { input: archive });
    return new Map(navigationPages().map((page) => {
      const path = join(directory, `${page}.mdx`);
      const { prose, fences } = readSource(join(docs, `${page}.mdx`));
      const current = words([prose, ...fences.map(({ code }) => code)].join(" "));
      return [page, existsSync(path) ? expectedLines(readSource(path, directory)).filter((line) => !current.includes(line)) : []];
    }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const stale = without ? linesOnlyIn(without) : new Map();

const results = await Promise.all(navigationPages().map(async (page) => {
  const response = await fetch(`${origin}/${page}.md`, { signal: AbortSignal.timeout(20_000) })
    .catch((error) => ({ ok: false, status: error.message }));
  if (!response.ok) return `${page}: not served (${response.status})`;
  const served = words(await response.text());
  const missing = expectedLines(readSource(join(docs, `${page}.mdx`))).filter((line) => !served.includes(line));
  const kept = (stale.get(page) ?? []).filter((line) => served.includes(line));
  if (kept.length > 0) return `${page}: still shows ${without}, such as "${kept[0].slice(0, 80)}"`;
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
