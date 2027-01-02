// The npm release has the same version number as this repository's SDK but lacks the
// entry points that the example imports, so name the fix instead of failing later.
import { createRequire } from "node:module";

const { exports } = createRequire(import.meta.url)("sendify/package.json");
if (!exports?.["./client"] || !exports["./server"]) {
  console.error("This example needs the SDK built from this repository. Run `npm run setup`.");
  process.exit(1);
}
