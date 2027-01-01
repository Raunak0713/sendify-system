# Sendify documentation

These guides are published with [Mintlify](https://mintlify.com/docs). Pages are listed in `docs.json`.

## Preview

```bash
npx mint dev
```

## Edit an example

Code that appears on more than one page lives in `snippets/` and is imported by each page. Edit it there.

Give every TypeScript example a file name after the language, such as `ts lib/sendify.ts`. The check writes each example to that path in `fixtures/app` and compiles it there.

## Check the guides

From the repository root, install the fixture and the SDK once. Repeat the last three commands after an SDK change.

```bash
npm --prefix sendify-docs/fixtures/app ci
npm --prefix sendify run build
(cd sendify && npm pack --pack-destination /tmp)
npm --prefix sendify-docs/fixtures/app install --no-save --package-lock=false /tmp/sendify-1.20.58.tgz
```

`check-docs.mjs` checks links, compiles the examples, and compares the feed options with the SDK. It reports the page and line of each problem. `--boundary` also confirms that a browser component can't import the sender.

```bash
node sendify-docs/scripts/check-docs.mjs --boundary
```

`test-recipes.mjs` runs the auction recipe with a normal, empty, rejected, and uncertain send. It also runs the send key check before and after a replacement.

```bash
node sendify-docs/scripts/test-recipes.mjs
```

`smoke-react.mjs` builds the separate React app with Vite, confirms that the send key stays out of it, and calls the Express routes.

```bash
node sendify-docs/scripts/smoke-react.mjs
```

`smoke-quickstart.mjs` runs the quickstart's code and follows its checkpoints in Chrome. Clerk, Convex, and the Sendify API are local stand-ins. The relay is the real one.

```bash
npm --prefix sendify-socket run build
node sendify-docs/scripts/smoke-quickstart.mjs
```
