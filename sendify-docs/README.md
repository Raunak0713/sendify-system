# Sendify documentation

These guides are published with [Mintlify](https://mintlify.com/docs). Pages are listed in `docs.json`.

To put a change on the public site, follow [Publish a change](#publish-a-change).

## Preview

Use the Node.js version in `.node-version`. From this folder, install the locked tools once and start the preview:

```bash
npm ci
npm run preview
```

It opens at `http://localhost:3000`. After an edit, run `npm run check`, which takes a few seconds, and `npm run check:preview`, which opens every guide in Chrome. `package.json` pins two versions, so every machine renders the same pages:

| Tool | Pinned in |
| --- | --- |
| Mintlify CLI | `devDependencies.mint` and `package-lock.json` |
| Mintlify page renderer, which the CLI downloads | `--client-version` in the `preview` script |

Don't use a global `mint`, because it downloads the newest renderer. To update, change both versions together, run `npm install`, and run the preview check below. The public site uses Mintlify's own renderer version, which can't be pinned here, so still read a changed page on its preview link before merging.

## Edit an example

Code that appears on more than one page lives in `snippets/` and is imported by each page. Edit it there.

Give every TypeScript example a file name after the language, such as `ts lib/sendify.ts`. The check writes each example to that path in `fixtures/app` and compiles it there.

### Write an example page

Name the page and its address after the framework and database, and add it to `examples.mdx`. State near the top whether it is a **Runnable example** or an **Illustrative example**, and list what the reader supplies under `## What you need`. A runnable example needs an entry point and a test that calls it. Keep the database and the session check replaceable, so the test needs no account or server. The made-up accounts are in `fixtures/example-data.json`.

## Replace a brand asset

Each asset has one source. Replace that file and keep its name, size, and background, so nothing else needs to change.

| Where readers see it | Source | Size and background | Description |
| --- | --- | --- | --- |
| Header, light theme | `logo/light.svg` | 280 by 80, transparent, dark text | Added by Mintlify from the site's name |
| Header, dark theme | `logo/dark.svg` | 280 by 80, transparent, light text | The same |
| Browser tab, both themes | `favicon.svg` | 64 by 64, black with a white edge | None |
| Links, buttons, and the current page | `colors` in `docs.json`: `primary` for the light theme, `light` for the dark theme | Text on the page background | None |
| Pictures of the feed | `images/feed`, made by `capture-feed.mjs --write`. Don't edit them by hand. | 452 wide at double density, one for each theme | In the guide that shows them |

The dashboard has its own copies of the logo in `sendify-dashboard/public`. Change both in a rebrand. `check-structure.mjs` fails for a missing or unused asset, and `check-appearance.mjs` fails if a theme or a narrow screen shows the wrong logo.

## Link to another page

Link to a guide by its path, such as `/installation`, so the link stays inside a preview. Every other address must be listed in `scripts/destinations.mjs` with the dashboard page that serves it. The check fails for an unlisted address and for a dashboard page that was moved or removed. Previews link to the production dashboard, because it is the only hosted one. Keep links to Mintlify's own dashboard in this file.

## Rename or remove a page

A published address is a promise to bookmarks, search results, and links in other apps. `scripts/published-pages.json` lists every address that was ever published. Never remove a line from it.

1. Rename the file, and change its entry in `docs.json` and every link to it.
2. Add the old and new addresses to `redirects` in `docs.json`. Mintlify serves these on the public site, on preview links, and in the local preview. Point straight at the final page, not at another redirect.
3. Add the new address to `scripts/published-pages.json`.

```json
"redirects": [{ "source": "/old-name", "destination": "/new-name" }]
```

To remove a page, redirect it to the guide that answers the same question. Before you rename a section heading, search for links to it. `check-structure.mjs` fails for an old address without a redirect, a redirect to a missing page or section, and a link that still uses an old address. `smoke-preview.mjs` opens every old address. After publishing, open one on the public site too.

## Record a release

Before an SDK version is published, add it to the top of the table in `release-notes.mdx` with its date, what can break, and its known limitations. If it can break an app, add the steps to `versions.mdx` and link to them. The check fails if the SDK's version isn't first in the table or a breaking version has no steps.

## Check the guides

`check-structure.mjs` is the fast one. It checks `docs.json`, the navigation, MDX syntax, images, and links, and names the file to fix. It also breaks a copy of the guides in several ways and confirms that each mistake is caught. It needs only the tools from [Preview](#preview).

```bash
npm --prefix sendify-docs run check
```

For the others, from the repository root, install the fixture and the SDK once. Repeat the last three commands after an SDK change.

```bash
npm --prefix sendify-docs/fixtures/app ci
npm --prefix sendify run build
(cd sendify && npm pack --pack-destination /tmp)
npm --prefix sendify-docs/fixtures/app install --no-save --package-lock=false /tmp/sendify-1.20.58.tgz
```

`check-docs.mjs` repeats the structure check, compiles the examples, and compares the feed options with the SDK. It reports the page and line of each problem. `--boundary` also confirms that a browser component can't import the sender.

```bash
node sendify-docs/scripts/check-docs.mjs --boundary
```

`test-recipes.mjs` runs the auction and event examples with a normal, empty, rejected, and uncertain send. Their databases are in memory, and the event example runs in Express. `smoke-quickstart.mjs` also calls the auction route in Next.js. It also runs the send key check before and after a replacement.

```bash
node sendify-docs/scripts/test-recipes.mjs
```

`smoke-next.mjs` builds the Next.js examples for production. It confirms that the feed renders and that the sender stays out of browser code.

```bash
node sendify-docs/scripts/smoke-next.mjs
```

`smoke-react.mjs` builds the separate React app with Vite, opens it in Chrome, confirms that the send key stays out of it, and calls the Express routes.

```bash
node sendify-docs/scripts/smoke-react.mjs
```

`smoke-quickstart.mjs` runs the quickstart's code and follows its checkpoints in Chrome. Clerk, Convex, and the Sendify API are local stand-ins. The relay is the real one.

```bash
npm --prefix sendify-socket run build
node sendify-docs/scripts/smoke-quickstart.mjs
```

`capture-feed.mjs` opens the real feed in every state on the feed states page, in both themes. It fails if the feed shows different text from the page. After a visible change to the feed, add `--write` to replace the pictures, and read the page again.

```bash
node sendify-docs/scripts/capture-feed.mjs
```

`smoke-preview.mjs` starts the pinned preview, opens every guide in Chrome, and compares each one with this checkout. It needs the preview tools from [Preview](#preview).

`check-appearance.mjs` then checks what readers see and hear in the light and dark themes:

- **Headings.** Start each page at `##`, don't skip a level, and name the task. The check compares the rendered headings and table of contents with the guide.
- **Colors.** Text needs a contrast of at least 4.5 with its background, and icons, underlines, and focus rings need 3. The check measures them, and presses Tab through a page to confirm that every control shows a ring. Site colors are in `docs.json`, and focus rings in `style.css`.
- **Small screens.** Every guide must fit 320 pixels and 200% zoom. Long code and wide tables may scroll, but only inside themselves. The check also opens the menu, follows a link, and copies and scrolls code with the keyboard alone.
- **Pictures.** Give a picture one description of what it shows, and repeat it word for word on the light and dark versions. Use empty alt text only for decoration.

```bash
npm --prefix sendify-docs run check:preview
```

## Publish a change

### Who and where

| Item | Value |
| --- | --- |
| Owner | The repository owner. They administer the Mintlify project and its GitHub App, approve changes to `main`, and repair a failed publish. |
| Source | `Raunak0713/sendify-system`, branch `main`, folder `/sendify-docs` |
| Published branch | `docs-live`, folder `/sendify-docs`. The **Documentation examples** workflow copies the guides there from `main` after every check passes. Don't push to it. |
| Staging | A Mintlify preview of the pull request. Previews need a paid Mintlify plan and are public by default. |
| Production | `https://docs.sendify.100xbuild.com`, built by Mintlify from the published branch |
| Access to ask the owner for | Write access to this repository, and a Mintlify role that can open **Publishes** |

Mintlify has to be connected to that source once. Until it is, the public site keeps building from the older `Raunak0713/docs` repository, and merging here doesn't publish anything. The owner makes the change in Mintlify:

1. Give the Mintlify GitHub App access to `Raunak0713/sendify-system`, under the owner's GitHub App settings.
2. In [Git settings](https://app.mintlify.com/settings/project/git-settings), select that repository and the `docs-live` branch. Don't select `main`, because Mintlify would publish a change before its checks finish.
3. Turn on **docs.json is in a subdirectory**, enter `/sendify-docs`, and save. Saving publishes `docs-live` immediately.
4. Confirm the result with step 5 below.

### Release records

Every publish to `docs-live` has a tag, `docs-<date>-<commit>`. Its message records the commit, the Node.js version, the relay's publication format, and the SDK that the examples ran with: its version, the archive's `integrity`, a digest of its files, and whether npm has that build. The tags are also the list of versions that the public site can go back to.

```bash
git fetch origin --tags
git tag --list 'docs-*' --sort=-creatordate --format='%(refname:short) %(contents)'
```

The workflow run keeps the SDK archive and the record for 90 days. A failed example, link, or preview check stops the workflow before the record is written, so nothing is published. `npm` in the record is `another build has this version` until this SDK is released.

To repeat what a record describes, run this from the repository root. It rebuilds the SDK from the recorded commit in a temporary folder, compares its files with the record, compiles the guides' examples with it, and follows the quickstart until a notification appears. It needs Chrome and takes one to two minutes.

```bash
git fetch origin --tags
node sendify-docs/scripts/rehearse.mjs <docs tag>
```

### Release the SDK and the guides together

The guides, SDK, API, relay, and examples share this repository, so one commit on `main` is the release candidate for all of them. The repository owner runs the release, in this order:

1. **Prepare.** Set the version in `sendify/package.json` and [add its release note](#record-a-release). Keep "built from this repository" in the guides. Merge, and wait for every workflow on that commit to pass. The quickstart check has then used the packed SDK with this commit's relay.
2. **Deploy the services.** Deploy Convex, then the [relay](../sendify-socket/README.md#deploy-a-release), then the dashboard, all from that commit. Apps on npm 1.20.58 and earlier lose their feeds at this step, so tell their owners first.
3. **Publish the SDK.** Stage and publish it with the [**SDK release** workflow](../sendify/README.md#sdk-releases). Before you publish, compare the staged SHA-256 with the archive in `docs-release-<commit>` from the **Documentation examples** run, so npm gets the exact files that were checked.
4. **Publish the guides.** In a second change, replace "built from this repository" with the npm version and the install command. The workflow refuses to publish the guides while npm doesn't have that exact archive.
5. **Confirm.** Run `rehearse.mjs` for the new tag, and [compare the public site](#steps-for-each-change) with the commit.

Fill in this record in the pull request for step 4:

| Item | Where to find it |
| --- | --- |
| Commit, SDK version, `integrity`, and publication format | The docs tag |
| API and relay | The oldest commit that the guides work with. Use the tag's commit unless an older one was tested. |
| Relay revision in production | `GET /livez` |
| Result of `rehearse.mjs` | Its last line, with the date |

### Steps for each change

1. Create a branch, edit the guides, and run [the checks](#check-the-guides).
2. Open a pull request to `main`. Wait for the **Documentation examples** workflow to pass.
3. If a link, a page's position, or the layout changed, review a preview. In the pull request's **Checks** tab, select **Mintlify Deployment** and then **Build preview**. Read the changed pages. To compare the whole preview with your branch, run this with the preview's address.

   ```bash
   node sendify-docs/scripts/check-live.mjs https://<preview address>
   ```

   Without previews, run `npm run preview` on the branch and review the pages there.
4. The owner reviews and merges the pull request. The workflow runs again on `main`. If it passes, it publishes the guides to `docs-live`, with no separate approval. If it fails, the public site stays as it was.
5. Open [Publishes](https://app.mintlify.com/publishes) in Mintlify and find the newest commit of `docs-live`. Its message names the commit on `main` that it came from. When it has succeeded, check out that commit on `main` and compare the public site with it.

   ```bash
   node sendify-docs/scripts/check-live.mjs
   ```

   The check lists each guide that is missing or has different text. Styles and images aren't compared. It also opens each dashboard address that the guides link to.

### If a publish fails or is wrong

| What you see | What to do |
| --- | --- |
| The change isn't on `docs-live` | Open the workflow run for the merge commit and fix the check that failed. |
| The `docs-live` commit isn't under **Publishes** | Check the repository, branch, and folder in Git settings, and that the GitHub App can read this repository. Then select **Manual update**. |
| The publish failed or partially failed | Open its details, fix the page it names, and merge the fix. |
| The publish succeeded, but the check lists differences | Confirm that you checked out the commit that `docs-live` names. Wait a few minutes and run it again. |
| A wrong page is public | Follow [Undo a docs release](RUNBOOK.md). |
