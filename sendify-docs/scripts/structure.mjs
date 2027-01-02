// The checks that need no SDK build: docs.json, navigation, MDX, images, links, and snippets.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { compile } from "@mdx-js/mdx";
import { destinations } from "./destinations.mjs";
import { collectSources, docs } from "./docs.mjs";

const slug = (heading) => heading.toLowerCase().replace(/[`'’.,?()]/g, "").trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Returns problems that name the file to fix. `linked` collects the external addresses that were found. */
function checkLinks({ path, prose }, anchors, linked, root) {
  const name = relative(root, path);
  const found = [];
  for (const [, target] of prose.matchAll(/(?:\]\(|(?:href|src)=")(\/[^)\s"]*)[)"]/g)) {
    if (/\.\w+$/.test(target)) {
      if (!existsSync(join(root, target))) found.push(`${name} uses ${target}, which does not exist`);
      continue;
    }
    const [page, anchor] = target.slice(1).split("#");
    if (!anchors.has(page)) found.push(`${name} links to ${target}, which is not in the navigation`);
    else if (anchor && !anchors.get(page).has(anchor)) found.push(`${name} links to a missing section: ${target}`);
  }
  // A full address takes readers out of the version or preview they opened.
  for (const [, target] of prose.matchAll(/(?:\]\(|href=")(https?:\/\/[^)\s"]*)[)"]/g)) {
    linked.add(target);
    if (/^(?:docs\.sendify\.100xbuild\.com|(?:www\.)?sendify\.com)$/.test(new URL(target).hostname)) {
      found.push(`${name} links to ${target}. Use a path such as /installation for a guide`);
    } else if (!destinations.has(target)) {
      found.push(`${name} links to ${target}, which is not in scripts/destinations.mjs`);
    }
  }
  return found;
}

async function checkMdx({ path }, root) {
  // Keep the line count, so that the reported line is the one to fix.
  const text = readFileSync(path, "utf8").replace(/^---\n[\s\S]*?\n---$/m, (matter) => matter.replace(/[^\n]/g, ""));
  try {
    await compile(text);
    return [];
  } catch (error) {
    return [`${relative(root, path)}:${error.line ?? 1} is not valid MDX: ${error.reason ?? error.message}`];
  }
}

export async function checkStructure(root = docs) {
  let config;
  let collected;
  try {
    config = JSON.parse(readFileSync(join(root, "docs.json"), "utf8"));
  } catch (error) {
    return { pages: [], sources: new Map(), problems: [`docs.json is not valid JSON: ${error.message}`] };
  }
  try {
    collected = collectSources(root);
  } catch (error) {
    return { pages: [], sources: new Map(), problems: [error.message] };
  }
  const { pages, sources, problems } = collected;

  for (const page of new Set(pages.filter((page, index) => pages.indexOf(page) !== index))) {
    problems.push(`docs.json lists ${page} more than once`);
  }
  for (const file of readdirSync(root).filter((file) => file.endsWith(".mdx"))) {
    if (!pages.includes(file.slice(0, -4))) problems.push(`docs.json does not list ${file}, so readers can't find it`);
  }
  for (const asset of [config.favicon, config.logo].flatMap((value) => typeof value === "object" ? Object.values(value) : value)) {
    if (asset?.startsWith("/") && !existsSync(join(root, asset))) problems.push(`docs.json uses ${asset}, which does not exist`);
  }

  const anchors = new Map(pages.map((page) => {
    const source = sources.get(join(root, `${page}.mdx`));
    return [page, new Set([...(source?.prose ?? "").matchAll(/^#{2,4} (.+)$/gm)].map(([, heading]) => slug(heading)))];
  }));
  const linked = new Set();
  for (const source of sources.values()) {
    problems.push(...checkLinks(source, anchors, linked, root), ...await checkMdx(source, root));
    if (/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/i.test([source.prose, ...source.fences.map(({ code }) => code)].join("\n"))) {
      problems.push(`${relative(root, source.path)} contains an email address. Examples use opaque account IDs`);
    }
  }
  for (const page of pages) {
    const source = sources.get(join(root, `${page}.mdx`));
    if (source && !/^---\n(?=[\s\S]*?^title: ".+"$)(?=[\s\S]*?^description: ".+"$)[\s\S]*?^---$/m.test(source.prose)) {
      problems.push(`${page}.mdx needs a title and a description`);
    }
  }

  const href = config.navbar?.primary?.href;
  linked.add(href);
  if (!destinations.has(href)) problems.push(`docs.json's header button opens ${href}, which is not in scripts/destinations.mjs`);
  for (const [target, files] of destinations) {
    if (!linked.has(target)) problems.push(`scripts/destinations.mjs lists ${target}, which no guide uses`);
    for (const file of files) {
      if (!existsSync(join(docs, "..", file))) problems.push(`${target} has no dashboard page at ${file}`);
    }
  }
  for (const file of readdirSync(join(root, "snippets"))) {
    if (!sources.has(join(root, "snippets", file))) problems.push(`snippets/${file} is not used by any page`);
  }
  return { pages, sources, problems };
}
