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
const append = (file, text) => (root) => appendFileSync(join(root, file), `\n${text}\n`);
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
  [edit("example-1.mdx", "**Runnable example.**", "**Note.**"), "example-1.mdx doesn't say whether the example is runnable or illustrative"],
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
    for (const entry of ["docs.json", "favicon.svg", "images", "logo", "snippets", ...pages.map((page) => `${page}.mdx`)]) {
      cpSync(join(docs, entry), join(directory, entry), { recursive: true });
    }
    make(directory);
    const found = (await checkStructure(directory)).problems;
    const caught = found.some((problem) => typeof expected === "string" ? problem.startsWith(expected) : expected.test(problem));
    if (!caught) problems.push(`The check missed: ${expected}. It reported:\n${found.join("\n")}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (problems.length > 0) {
  console.error(problems.map((problem) => `- ${problem}`).join("\n"));
  process.exit(1);
}
console.log(`The structure of ${pages.length} guides is valid, and ${mistakes.length} deliberate mistakes were rejected.`);
