# Undo a docs release

Use this when a wrong, broken, or early guide is public. The repository owner decides when to roll back. Anyone with write access to `Raunak0713/sendify-system` can do it. Mintlify access isn't needed, except to read **Publishes** when a build fails.

The public site is built from the `docs-live` branch. Each release has a tag, `docs-<date>-<commit>`, and [its record](README.md#release-records) says what it was checked with.

## Roll back

1. List the releases, newest first. The one before the problem is the last good release.

   ```bash
   git fetch origin --tags
   git tag --list 'docs-*' --sort=-creatordate --format='%(refname:short) %(creatordate:iso)'
   ```

2. In GitHub, open **Actions**, select **Documentation rollback**, then **Run workflow**, and enter that tag. Or run:

   ```bash
   gh workflow run docs-rollback.yml -f tag=<last good tag>
   ```

   It adds a commit to `docs-live` with the earlier guides. Nothing is deleted or force pushed. Mintlify then builds it like any other change.
3. [Confirm recovery](#confirm-recovery).
4. Fix or revert the change on `main`. Until the guides there change, the workflow doesn't publish the version you rolled back, even when other code is merged. The next change to the guides publishes normally, so make sure it contains the fix.

To undo a mistaken rollback, run it again with the newer tag.

If the **Documentation rollback** workflow can't run, do the same from a clone with `node sendify-docs/scripts/publish.mjs --roll-back <last good tag>`. Mintlify's own **Roll back** button is faster, but only its Enterprise plan has it, and it doesn't change `docs-live`.

## Confirm recovery

These checks only read the public site. Use a clean checkout of the last good tag's source commit, which the workflow prints.

```bash
git checkout <source commit>
node sendify-docs/scripts/check-live.mjs --without <bad tag>
```

- [ ] The command says that the site serves every guide. It also fails if a page still shows text that only the bad release had.
- [ ] `/introduction`, `/quickstart`, `/installation`, and the page that was wrong open in a private browser window, in light and dark mode.
- [ ] The newest commit of `docs-live` is the newest successful entry under **Publishes** in Mintlify.
- [ ] You recorded the bad tag, the restored tag, the new `docs-live` commit, and the start and end times.

If the site still shows the bad release after 10 minutes, open **Publishes**. If the build failed, its details name the cause. If there is no build, check the Git settings in [Who and where](README.md#who-and-where).

## Drill

The drill publishes a harmless change to an isolated site, rolls it back, and times both. A temporary repository stands in for GitHub, and the pinned preview stands in for the public site. The **Documentation examples** workflow runs it for every change.

```bash
node sendify-docs/scripts/drill-rollback.mjs
```

| Date | Environment | Change shown after | Rollback confirmed after | Result |
| --- | --- | ---: | ---: | --- |
| 2027-01-02 | Isolated, macOS with Node.js 26 | 0.4 s | 0.6 s | Restored the last good guides |

These times leave out GitHub's and Mintlify's queues and the Mintlify build, which take most of a real rollback. After Mintlify is connected to `docs-live`, repeat the steps above with a harmless change to the public site, and add a row with both revisions and the elapsed time.
