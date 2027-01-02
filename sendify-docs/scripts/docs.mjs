import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const docs = fileURLToPath(new URL("../", import.meta.url));
export const app = join(docs, "fixtures/app");
const generated = ["app", "client", "components", "lib", "middleware.ts", "server"];

/** `root` is another copy of this folder, such as a deliberately broken one. */
export function navigationPages(root = docs) {
  const { navigation } = JSON.parse(readFileSync(join(root, "docs.json"), "utf8"));
  return navigation.tabs.flatMap(({ groups }) => groups.flatMap(({ pages }) => pages));
}

export function readSource(path, root = docs) {
  const text = readFileSync(path, "utf8");
  const lines = text.split("\n");
  const fences = [];
  let open = null;
  lines.forEach((line, index) => {
    const fence = /^\s*```(.*)$/.exec(line);
    if (!fence) return;
    if (open) {
      fences.push({ ...open, code: lines.slice(open.line, index).join("\n") });
      open = null;
      return;
    }
    const [language = "", file] = fence[1].trim().split(/\s+/);
    // `line` is the 1-based line of the opening fence, so code line n is at line + n.
    open = { source: path, line: index + 1, language, file };
  });
  if (open) throw new Error(`${relative(root, path)}:${open.line} opens a code block that never closes`);

  const prose = text.replace(/^\s*```.*\n[\s\S]*?^\s*```\s*$/gm, "");
  const snippets = [...prose.matchAll(/^import (\w+) from "(\/snippets\/[^"]+)";$/gm)]
    .map(([, name, file]) => ({ name, path: join(root, file), used: prose.includes(`<${name} />`) }));
  return { path, prose, fences, snippets };
}

/** Writes every TypeScript example to the fixture app and remembers where each came from. */
export function writeExamples(sources) {
  for (const entry of generated) rmSync(join(app, entry), { recursive: true, force: true });
  // Next keeps route types from earlier builds, including pages that no longer exist.
  rmSync(join(app, ".next/types"), { recursive: true, force: true });
  const problems = [];
  const origins = new Map();
  for (const { fences } of sources) {
    for (const fence of fences) {
      if (!/^(?:ts|tsx|js|jsx)$/.test(fence.language)) continue;
      const at = `${relative(docs, fence.source)}:${fence.line}`;
      if (!fence.file) {
        problems.push(`${at} needs a file name after the language`);
        continue;
      }
      if (!generated.includes(fence.file.split("/")[0])) {
        problems.push(`${at} names a file outside ${generated.join(", ")}`);
        continue;
      }
      const previous = origins.get(fence.file);
      if (previous) {
        if (previous.code !== fence.code || previous.source !== fence.source) {
          problems.push(`${at} repeats ${fence.file}. Move the example to snippets/ and import it`);
        }
        continue;
      }
      origins.set(fence.file, fence);
      const target = join(app, fence.file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `${fence.code}\n`);
    }
  }
  return { origins, problems };
}

/** Made-up accounts for the auction and event examples. */
export const exampleAccounts = JSON.parse(readFileSync(join(docs, "fixtures/example-data.json"), "utf8")).accounts;

/** Replaces the auction example's database and session check with an app that runs in memory. */
export function writeAuctionFixture() {
  writeFileSync(join(app, "lib/db.ts"), `import "server-only";
const users: { id: string; interests: string[] }[] = ${JSON.stringify(exampleAccounts)};
const auctions: { id: string; title: string; category: string }[] = [];
export const db = {
  auction: { create: async ({ data }: { data: { title: string; category: string } }) => {
    const auction = { id: \`auction-\${auctions.length + 1}\`, ...data };
    auctions.push(auction);
    return auction;
  } },
  user: { findMany: async ({ where }: { where: { interests: { has: string } } }) =>
    users.filter(({ interests }) => interests.includes(where.interests.has)).map(({ id }) => ({ id })) },
};
`);
  writeFileSync(join(app, "lib/currentSeller.ts"), `import "server-only";
import { headers } from "next/headers";
export const getSellerId = async () => (await headers()).get("x-fixture-seller");
`);
}

/** Rewrites compiler diagnostics to the guide and line that contain the example. */
export function locateDiagnostics(output, origins) {
  return output.split("\n").filter((line) => /error TS\d+/.test(line)).map((line) => {
    const match = /^(.+?)\((\d+),(\d+)\): (.*)$/.exec(line);
    const origin = match && origins.get(match[1]);
    return origin ? `${relative(docs, origin.source)}:${origin.line + Number(match[2])}:${match[3]} ${match[4]}` : line;
  });
}

export function collectSources(root = docs) {
  const pages = navigationPages(root);
  const problems = [];
  const sources = new Map();
  for (const page of pages) {
    const path = join(root, `${page}.mdx`);
    if (!existsSync(path)) {
      problems.push(`docs.json lists ${page}, which does not exist`);
      continue;
    }
    const source = readSource(path, root);
    sources.set(path, source);
    for (const snippet of source.snippets) {
      if (!existsSync(snippet.path)) problems.push(`${page}.mdx imports a missing snippet: ${relative(root, snippet.path)}`);
      else if (!sources.has(snippet.path)) sources.set(snippet.path, readSource(snippet.path, root));
      if (!snippet.used) problems.push(`${page}.mdx imports ${snippet.name} without using it`);
    }
  }
  return { pages, sources, problems };
}
