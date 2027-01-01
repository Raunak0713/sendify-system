# Sendify demo

A Next.js app with its own Clerk sign-in, Convex backend, and notification inbox. It
keeps demo projects, sends, and history apart from the Sendify dashboard.

## Set up

Use Node.js 22.12 or later and npm. Create a Clerk instance and a Convex deployment
used only for this demo, with synthetic accounts. Use a separate pair for each
environment that needs isolation, including hosted previews. Whoever owns the demo
deployment owns both.

1. Install the locked dependencies.

   ```bash
   npm ci --legacy-peer-deps
   ```

2. In Clerk, add a JWT template named `convex`. Copy `.env.example` to `.env.local`
   and fill in the first four settings. Git ignores `.env.local`.

3. Link the Convex deployment and give it the same Clerk issuer.

   ```bash
   npx convex dev --once
   ```

   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN <issuer>
   ```

   The first command reports the missing issuer on a new deployment. Run it again after setting the issuer.

4. Check the settings. The check names missing or mismatched settings and never prints
   their values. `--deployment` compares against the issuer stored on Convex.

   ```bash
   npm run check:config -- --deployment
   ```

5. Start the app and open [http://localhost:3000](http://localhost:3000).

   ```bash
   npm run dev
   ```

| Setting | Where to set it | What it controls |
| --- | --- | --- |
| `NEXT_PUBLIC_CONVEX_URL` | Next.js, before building | The Convex deployment origin used by the REST handlers and the browser inbox. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Next.js | Sign-in and the server session. Both belong to the same Clerk instance. |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex, and `.env.local` for the check | The issuer Convex trusts. It is the frontend API URL of that Clerk instance. |
| `DEMO_FEED_PROJECT_ID` | Next.js | The project shown by the inbox at `/`. |
| `DEMO_FEED_SAMPLE_RECIPIENT_ID` | Next.js | The Clerk user ID of the synthetic project owner. Enables the sample controls for that account. |

## Run the starter scenario

1. Sign in, open `/onboarding`, and create a project from the dashboard.
2. Open the project and select **Send a sample to yourself**. The table shows your
   account as the first recipient. Its **User ID** is your Clerk user ID, and the
   project ID is the last part of the page address.
3. Put those IDs in `DEMO_FEED_SAMPLE_RECIPIENT_ID` and `DEMO_FEED_PROJECT_ID`, then
   restart the app.
4. Open `/` and select **Reset my inbox** for an empty start.
5. Select **Send a sample to my inbox** and open the bell. Reload to see the same
   notification in history. Dismiss it or reset again to return to an empty inbox.

If a send fails with an unconfirmed result, select the button again. The retry keeps
its request key, so the inbox shows the sample once. The line above the bell shows
whether the inbox is live or offline.

To notify another synthetic account, use its Clerk user ID in `userIds` and sign in
as that recipient. See the [demo API contract](demo-api.md).

The inbox here is the demo's own component on its own backend. The published and
candidate SDK packages are checked separately by `npm run test:sdk-server` and
`scripts/smoke-sdk-client.mjs`.

## Data retention

An hourly Convex job deletes expired demo data in bounded batches. It keeps running
until nothing expired is left, so a record is deleted within about an hour of expiring.

| Data | Deleted |
| --- | --- |
| Notifications, with their text, links, and inbox entries | 30 days after the send |
| Saved request keys for retries | 30 days after the send |
| Recipients | Once they are 30 days old and have nothing in their inbox. A later send adds them again. |
| Daily send counts | After the UTC day ends |
| Projects and owners | Never by the job. Delete a project from the dashboard. |

A notification sent to a deleted project expires on the same schedule. Each batch logs
`demo_retention` with the number of records deleted. `done: true` marks the end of a run.
To run it now, use `npx convex run retention:sweep`. To empty only your own inbox, select
**Reset my inbox**.

## Verify a change

```bash
npm run verify
```

This lints, type-checks, tests the settings check, and runs `npm run smoke`. CI runs the
same command. The smoke check builds the app with fixture settings, starts the
production server, and verifies routing, browser bundles, hydration in Chrome, an
authenticated send and read, and the offline state. Clerk and Convex are replaced by
loopback stand-ins. The check fails if the server or browser contacts any undeclared
destination. Building downloads the app's fonts from Google Fonts. Set
`SDK_CHROMIUM_EXECUTABLE_PATH` to use a browser other than the installed Chrome.

The authorization and inbox tests run from `sendify-dashboard` with `npm run test:demo`.
