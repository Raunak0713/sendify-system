// Checks guide links, compiles every TypeScript example against the installed SDK,
// and compares the feed options with the SDK's declarations.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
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
function checkLinks({ path, prose }) {
  const found = [];
  for (const [, target] of prose.matchAll(/(?:\]\(|href=")(\/[^)\s"]*)[)"]/g)) {
    const [page, anchor] = target.slice(1).split("#");
    if (!anchors.has(page)) found.push(`${relative(docs, path)} links to ${target}, which is not in the navigation`);
    else if (anchor && !anchors.get(page).has(anchor)) found.push(`${relative(docs, path)} links to a missing section: ${target}`);
  }
  return found;
}
for (const source of sources.values()) {
  problems.push(...checkLinks(source));
}
for (const file of readdirSync(join(docs, "snippets"))) {
  if (!sources.has(join(docs, "snippets", file))) problems.push(`snippets/${file} is not used by any page`);
}

const manifest = JSON.parse(readFileSync(join(docs, "../sendify/package.json"), "utf8"));
const installed = JSON.parse(readFileSync(join(app, "node_modules/sendify/package.json"), "utf8"));
const install = sources.get(join(docs, "snippets/install-sdk.mdx"));
if (installed.version !== manifest.version || !install.fences.some(({ code }) => code.includes(`/sendify-${manifest.version}.tgz`))) {
  problems.push(`The install guide must name sendify-${manifest.version}.tgz, and the fixture must use that version`);
}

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

problems.push(...typecheck([...sources.values()]));

if (problems.length > 0) {
  console.error(problems.map((problem) => `- ${problem}`).join("\n"));
  process.exit(1);
}
console.log(`Checked ${pages.length} pages and compiled their examples against sendify@${installed.version}.`);
