// The fast gate: checks the guides' structure, and proves that it rejects common mistakes.
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dashboard } from "./destinations.mjs";
import { docs } from "./docs.mjs";
import { checkStructure } from "./structure.mjs";

const { pages, problems } = await checkStructure();

const edit = (file, from, to) => (root) => {
  const path = join(root, file);
  const text = readFileSync(path, "utf8");
  if (!text.includes(from)) throw new Error(`${file} no longer contains ${from}`);
  writeFileSync(path, text.replace(from, () => to));
};
const redirect = (...redirects) => (root) => {
  const path = join(root, "docs.json");
  const config = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...config, redirects: [...config.redirects ?? [], ...redirects] }));
};
// Renames the theme guide and every link to it, the way a maintainer would.
const rename = (root) => {
  cpSync(join(root, "theme.mdx"), join(root, "appearance.mdx"));
  rmSync(join(root, "theme.mdx"));
  for (const file of ["docs.json", ...pages.filter((page) => page !== "theme").map((page) => `${page}.mdx`)]) {
    const path = join(root, file);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll(/(?<=["(]\/?)theme(?=["#)])/g, "appearance"));
  }
};
const append = (file, text) => (root) => appendFileSync(join(root, file), `\n${text}\n`);
const copyGuides = (directory) => {
  for (const entry of ["docs.json", "favicon.svg", "images", "logo", "snippets", ...pages.map((page) => `${page}.mdx`)]) {
    cpSync(join(docs, entry), join(directory, entry), { recursive: true });
  }
};
const mistakes = [
  [(root) => rmSync(join(root, "theme.mdx")), "docs.json lists theme, which does not exist"],
  [edit("docs.json", '"theme",', ""), "docs.json does not list theme.mdx"],
  [edit("docs.json", '"theme",', '"theme", "theme",'), "docs.json lists theme more than once"],
  [edit("docs.json", '"theme",', '"theme"'), "docs.json is not valid JSON"],
  [edit("docs.json", "/logo/light.svg", "/logo/missing.svg"), "docs.json uses /logo/missing.svg, which does not exist"],
  [edit("introduction.mdx", "/images/feed/notifications-light.png", "/images/missing.png"), "introduction.mdx uses /images/missing.png, which does not exist"],
  [append("theme.mdx", '<img src="/favicon.svg" />'), "theme.mdx has a picture without alt text"],
  [edit("introduction.mdx", 'alt="The open feed', 'alt="Sendify light logo. The open feed'), "introduction.mdx describes /images/feed/notifications-light.png and"],
  [append("theme.mdx", "#### Detail"), 'theme.mdx skips a heading level at "Detail"'],
  [append("theme.mdx", "## That's it"), 'theme.mdx has the vague heading "That\'s it"'],
  [append("theme.mdx", "## Use it in your app"), 'theme.mdx repeats the heading "Use it in your app"'],
  [(root) => writeFileSync(join(root, "images/old.png"), ""), "images/old.png is not used by docs.json or any page"],
  [edit("examples.mdx", "](/nextjs-prisma-auction)", "](/quickstart)"), "examples.mdx does not link to nextjs-prisma-auction"],
  [edit("nextjs-prisma-auction.mdx", "**Runnable example.**", "**Note.**"), "nextjs-prisma-auction.mdx doesn't say whether the example is runnable or illustrative"],
  [rename, "/theme was published and no longer opens"],
  [rename, "scripts/published-pages.json does not list appearance"],
  [(root) => { rmSync(join(root, "theme.mdx")); redirect({ source: "/theme", destination: "/appearance" })(root); }, "docs.json redirects /theme to /appearance, which is not a guide"],
  [redirect({ source: "/old", destination: "/testing#missing" }), "docs.json redirects /old to a missing section: /testing#missing"],
  [redirect({ source: "/theme", destination: "/testing" }), "docs.json redirects /theme, which is a guide"],
  [redirect({ source: "/old", destination: "/testing" }, { source: "/old", destination: "/theme" }), "docs.json redirects /old more than once"],
  [append("theme.mdx", "<Card>"), /^theme\.mdx:\d+ is not valid MDX/],
  [append("theme.mdx", "{1 +}"), /^theme\.mdx:\d+ is not valid MDX/],
  [append("theme.mdx", "```ts"), /^theme\.mdx:\d+ opens a code block that never closes/],
  [edit("theme.mdx", "description:", "summary:"), "theme.mdx needs a title and a description"],
  ...[
    ["/missing-page", "links to /missing-page,"],
    ["/testing#missing-section", "links to a missing section: /testing#missing-section"],
    ["https://docs.sendify.100xbuild.com/theme", "links to https://docs.sendify.100xbuild.com/theme."],
    ["https://dashboard.mintlify.com/", "links to https://dashboard.mintlify.com/, which is not in"],
    [`${dashboard}/projects`, `links to ${dashboard}/projects, which is not in`],
  ].map(([target, expected]) => [append("theme.mdx", `[Link](${target})`), `theme.mdx ${expected}`]),
];
for (const [make, expected] of mistakes) {
  const directory = mkdtempSync(join(tmpdir(), "sendify-docs-"));
  try {
    copyGuides(directory);
    make(directory);
    const found = (await checkStructure(directory)).problems;
    const caught = found.some((problem) => typeof expected === "string" ? problem.startsWith(expected) : expected.test(problem));
    if (!caught) problems.push(`The check missed: ${expected}. It reported:\n${found.join("\n")}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

// A rename with a redirect leaves only the new address to record.
const renamed = mkdtempSync(join(tmpdir(), "sendify-docs-"));
try {
  copyGuides(renamed);
  rename(renamed);
  redirect({ source: "/theme", destination: "/appearance" })(renamed);
  const found = (await checkStructure(renamed)).problems;
  if (found.length !== 1 || !found[0].startsWith("scripts/published-pages.json does not list appearance")) {
    problems.push(`A correct rename was rejected:\n${found.join("\n")}`);
  }
} finally {
  rmSync(renamed, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.error(problems.map((problem) => `- ${problem}`).join("\n"));
  process.exit(1);
}
console.log(`The structure of ${pages.length} guides is valid, and ${mistakes.length} deliberate mistakes were rejected.`);
