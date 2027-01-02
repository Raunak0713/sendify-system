// Checks guide links, compiles every TypeScript example against the installed SDK,
// and compares the feed options with the SDK's declarations.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { dashboard, destinations } from "./destinations.mjs";
import { app, collectSources, docs, locateDiagnostics, readSource, writeExamples } from "./docs.mjs";

if (!existsSync(join(app, "node_modules/sendify/dist/client.d.ts"))) {
  throw new Error("Install the fixture and the SDK archive first. See README.md.");
}

const { pages, sources, problems } = collectSources();

const slug = (heading) => heading.toLowerCase().replace(/[`'’.,?()]/g, "").trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const anchors = new Map(pages.map((page) => {
  const source = sources.get(join(docs, `${page}.mdx`));
  return [page, new Set([...(source?.prose ?? "").matchAll(/^#{2,4} (.+)$/gm)].map(([, heading]) => slug(heading)))];
}));
const linked = new Set();
function checkLinks({ path, prose }) {
  const found = [];
  for (const [, target] of prose.matchAll(/(?:\]\(|href=")(\/[^)\s"]*)[)"]/g)) {
    const [page, anchor] = target.slice(1).split("#");
    if (!anchors.has(page)) found.push(`${relative(docs, path)} links to ${target}, which is not in the navigation`);
    else if (anchor && !anchors.get(page).has(anchor)) found.push(`${relative(docs, path)} links to a missing section: ${target}`);
  }
  // A full address takes readers out of the version or preview they opened.
  for (const [, target] of prose.matchAll(/(?:\]\(|href=")(https?:\/\/[^)\s"]*)[)"]/g)) {
    linked.add(target);
    if (/^(?:docs\.sendify\.100xbuild\.com|(?:www\.)?sendify\.com)$/.test(new URL(target).hostname)) {
      found.push(`${relative(docs, path)} links to ${target}. Use a path such as /installation for a guide`);
    } else if (!destinations.has(target)) {
      found.push(`${relative(docs, path)} links to ${target}, which is not in scripts/destinations.mjs`);
    }
  }
  return found;
}
for (const source of sources.values()) {
  problems.push(...checkLinks(source));
  if (/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/i.test([source.prose, ...source.fences.map(({ code }) => code)].join("\n"))) {
    problems.push(`${relative(docs, source.path)} contains an email address. Examples use opaque account IDs`);
  }
}
const { href } = JSON.parse(readFileSync(join(docs, "docs.json"), "utf8")).navbar.primary;
linked.add(href);
if (!destinations.has(href)) problems.push(`docs.json's header button opens ${href}, which is not in scripts/destinations.mjs`);
for (const [target, files] of destinations) {
  if (!linked.has(target)) problems.push(`scripts/destinations.mjs lists ${target}, which no guide uses`);
  for (const file of files) {
    if (!existsSync(join(docs, "..", file))) problems.push(`${target} has no dashboard page at ${file}`);
  }
}
for (const file of readdirSync(join(docs, "snippets"))) {
  if (!sources.has(join(docs, "snippets", file))) problems.push(`snippets/${file} is not used by any page`);
}

// A page that shows the test send must say that it is for a sandbox.
for (const page of pages) {
  const source = sources.get(join(docs, `${page}.mdx`));
  if (!source || page === "production") continue;
  const uses = source.snippets.map(({ path }) => relative(docs, path));
  const text = [source.prose, ...source.fences.map(({ code }) => code)].join("\n");
  const showsTestSend = uses.includes("snippets/test-send-route.mdx") || /\/sendify\/test\b|test page/.test(text);
  if (showsTestSend && page !== "introduction" && !uses.includes("snippets/sandbox.mdx")) {
    problems.push(`${page}.mdx shows a test send without snippets/sandbox.mdx`);
  }
}

const declaration = readFileSync(join(app, "node_modules/sendify/dist/client.d.ts"), "utf8");
const body = /interface NotificationFeedProps \{([\s\S]*?)\n\}/.exec(declaration)?.[1] ?? "";
const declared = [...body.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/^\s*(\w+)(\??): (.+);$/gm)]
  .map(([, name, optional, type]) => `${name}${optional} ${type === "Align" ? '"start" | "center" | "end"' : type}`);
const documented = [...sources.get(join(docs, "component.mdx")).prose
  .matchAll(/^\| `(\w+)` \| `((?:[^`])+)` \| (.+?) \|/gm)]
  .map(([, name, type, fallback]) => `${name}${fallback === "Required" ? "" : "?"} ${type.replaceAll("\\|", "|")}`);
if (declared.length === 0 || declared.join("\n") !== documented.join("\n")) {
  problems.push(`component.mdx options differ from the SDK.\nSDK:\n${declared.join("\n")}\nDocs:\n${documented.join("\n")}`);
}

const errorCodes = [...readFileSync(join(docs, "../sendify/src/sendError.ts"), "utf8").matchAll(/^ {2}\| "([A-Z_]+)"$/gm)].map(([, code]) => code);
if (errorCodes.length === 0) problems.push("The SDK's error codes could not be read from sendError.ts");
const reference = sources.get(join(docs, "reference.mdx")).prose;
for (const code of errorCodes) {
  if (!reference.includes(`\`${code}\``)) problems.push(`reference.mdx does not explain ${code}`);
}

const manifest = JSON.parse(readFileSync(join(docs, "../sendify/package.json"), "utf8"));
const installed = JSON.parse(readFileSync(join(app, "node_modules/sendify/package.json"), "utf8"));
const archives = [...sources.values()].flatMap(({ fences }) => fences.flatMap(({ code }) => code.match(/\/sendify-[\w.-]+\.tgz/g) ?? []));
if (installed.version !== manifest.version || archives.length === 0 ||
  archives.some((archive) => archive !== `/sendify-${manifest.version}.tgz`)) {
  problems.push(`The install guides must name sendify-${manifest.version}.tgz, and the fixture must use that version`);
}

// The published ranges must be the ones that the package declares.
const versions = sources.get(join(docs, "versions.mdx"));
const ranges = { "Node.js": manifest.engines.node, ...manifest.peerDependencies };
for (const [name, range] of Object.entries(ranges)) {
  const label = name === "Node.js" ? name : `\`${name}\``;
  if (!versions.prose.includes(`| ${label} | \`${range.replaceAll("|", "\\|")}\` |`)) {
    problems.push(`versions.mdx must give ${name} the range ${range}`);
  }
}
for (const page of ["versions", "installation"]) {
  const stated = [...sources.get(join(docs, `${page}.mdx`)).prose.matchAll(/(\d+\.\d+\.\d+) built from this repository/g)];
  if (stated.length === 0 || stated.some(([, version]) => version !== manifest.version)) {
    problems.push(`${page}.mdx must say that the guides cover ${manifest.version}`);
  }
}
// The newest release note must cover this SDK, and a breaking release needs upgrade steps.
const notes = sources.get(join(docs, "release-notes.mdx"));
const releases = [...notes.prose.matchAll(/^\| (\d+\.\d+\.\d+[^|]*) \| ([^|]+) \| (Yes|No|Not recorded) \| ([^|]+) \|$/gm)];
if (releases[0]?.[1] !== `${manifest.version} built from this repository` && releases[0]?.[1] !== manifest.version) {
  problems.push(`release-notes.mdx must start its table with ${manifest.version}`);
}
if (releases[0] && !notes.prose.includes(`\n## ${releases[0][1]}\n`)) problems.push(`release-notes.mdx has no section for ${releases[0][1]}`);
for (const [, version, , breaking, steps] of releases) {
  if (breaking === "Yes" && !steps.includes("](/versions#")) problems.push(`release-notes.mdx gives no upgrade steps for ${version}`);
}
const nextVersion = JSON.parse(readFileSync(join(app, "node_modules/next/package.json"), "utf8")).version.split(".").slice(0, 2).join(".");
if (!versions.prose.includes(`| ${nextVersion} with the App Router |`)) problems.push(`versions.mdx must name Next.js ${nextVersion}, which the examples use`);
// Readers use this command to tell the two builds with one version number apart.
const identify = versions.fences.map(({ code }) => /^node -p "(.+)"$/.exec(code)?.[1]).find(Boolean);
const identified = identify && spawnSync(process.execPath, ["-p", identify], { cwd: app, encoding: "utf8" }).stdout.trim();
if (identified !== "true") problems.push("The command in versions.mdx does not recognize the SDK that the guides cover");

function typecheck(examples) {
  const { origins, problems: layout } = writeExamples(examples);
  const result = spawnSync(process.execPath, [join(app, "node_modules/typescript/bin/tsc"), "--noEmit", "--incremental", "false", "--pretty", "false"], {
    cwd: app, encoding: "utf8",
  });
  const diagnostics = locateDiagnostics(result.stdout, origins);
  if (result.status !== 0 && diagnostics.length === 0) diagnostics.push(result.stdout + result.stderr);
  return [...layout, ...diagnostics];
}

// A check that accepts broken examples is worse than none, so prove that it rejects them.
const malformed = (name) => typecheck([readSource(join(docs, `fixtures/malformed/${name}.mdx`))]);
const expectProblem = (found, expected) => {
  if (!found.some((problem) => problem.startsWith(expected))) {
    problems.push(`The check missed ${expected}. It reported:\n${found.join("\n")}`);
  }
};
expectProblem(malformed("syntax"), "fixtures/malformed/syntax.mdx:10:");
const unsupported = malformed("imports");
expectProblem(unsupported, "fixtures/malformed/imports.mdx:9:");
expectProblem(unsupported, "fixtures/malformed/imports.mdx:10:");

const badLinks = checkLinks(readSource(join(docs, "fixtures/malformed/links.mdx")));
expectProblem(badLinks, "fixtures/malformed/links.mdx links to /missing-page,");
expectProblem(badLinks, "fixtures/malformed/links.mdx links to a missing section: /testing#missing-section");
expectProblem(badLinks, "fixtures/malformed/links.mdx links to https://docs.sendify.100xbuild.com/theme.");
for (const target of ["https://dashboard.mintlify.com/", `${dashboard}/projects`]) {
  expectProblem(badLinks, `fixtures/malformed/links.mdx links to ${target}, which is not in`);
}

problems.push(...typecheck([...sources.values()]));

if (problems.length === 0 && process.argv.includes("--boundary")) {
  // The sender module must fail a browser build and name a missing setting on the server.
  const page = join(app, "app/testing/page.tsx");
  const original = readFileSync(page, "utf8");
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
  writeFileSync(page, '"use client";\nimport { sendify } from "@/lib/sendify";\nexport default function Page() { return <p>{String(sendify)}</p>; }\n');
  const build = spawnSync("npx", ["next", "build"], { cwd: app, env, encoding: "utf8" });
  writeFileSync(page, original);
  if (build.status === 0 || !/server-only/.test(build.stdout + build.stderr)) {
    problems.push("A browser component could import lib/sendify.ts");
  }
  const bundled = execFileSync(process.execPath, ["--input-type=module", "-e", `
    import ts from "typescript";
    import { readFileSync } from "node:fs";
    const source = readFileSync("lib/sendify.ts", "utf8").replace('import "server-only";', "");
    console.log(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
  `], { cwd: app, encoding: "utf8" });
  const settings = { SENDIFY_API_KEY: "fixture-key", SENDIFY_PROJECT_ID: "fixture-project" };
  const start = (values) => spawnSync(process.execPath, ["--input-type=module", "-e", bundled], {
    cwd: app, encoding: "utf8", env: { PATH: process.env.PATH, ...values },
  });
  for (const name of Object.keys(settings)) {
    const result = start({ ...settings, [name]: "" });
    if (result.status === 0 || !result.stderr.includes(`Set ${name} in the server environment.`)) {
      problems.push(`The sender did not name its missing setting ${name}`);
    }
  }
  if (start(settings).status !== 0) problems.push("The sender did not start with both settings");
}

if (problems.length > 0) {
  console.error(problems.map((problem) => `- ${problem}`).join("\n"));
  process.exit(1);
}
console.log(`Checked ${pages.length} pages and compiled their examples against sendify@${installed.version}.`);
