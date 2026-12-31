# Dashboard release

Use the Node version in [.node-version](.node-version) and its bundled npm.
From the repository root, install the dashboard, SDK, and relay dependencies
with `npm ci --legacy-peer-deps` in each package. The Next.js release workflow
checks lint, types, tests, and a production build on pull requests and pushes
to main. The dashboard, ESLint configuration, and bundle analyzer use the same
reviewed Next.js version.

## Staging

1. Set the public staging settings in the GitHub `dashboard-staging`
   environment. The release workflow reads `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`,
   `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_APP_URL`, and
   `NEXT_PUBLIC_SOCKET_SERVER_URL`. Use isolated staging providers. Billing is
   disabled in the staging build.
2. Run **Dashboard release** on main with the candidate run input empty. This
   uses fresh lockfile installs, reruns dashboard validation, and uploads the
   standalone Linux x64 archive and its SHA-256 digest.
3. Download the candidate archive, verify it with
   `sha256sum --check dashboard.sha256`, and extract it in the staging
   deployment. Set the same `NEXT_PUBLIC_*` values used at build time,
   including `NEXT_PUBLIC_SENDIFY_BILLING_ENABLED=false`,
   `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`, and
   `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`. Supply the matching
   `CLERK_SECRET_KEY` and `CLERK_JWT_ISSUER_DOMAIN` on the staging host.
   Run `node server.js` with the pinned Node version and the `HOSTNAME`
   and `PORT` required by the deployment. The archive includes public and
   static assets. The build does not receive runtime secrets.

## Production promotion

Set `DASHBOARD_STAGING_URL` in the GitHub `dashboard-production` environment
and configure its main branch restriction and required reviewers. Run
**Dashboard release** on main with the staging candidate run ID. The gate
checks that the candidate passed for the selected revision, verifies its
archive digest, and matches the staged build record and a compiled asset
byte for byte. It also checks that the dashboard landing page renders.

Record the successful gate run and archive digest in the production release
record. Promote only that reviewed source revision through the deployment
provider. Build it with the same locked toolchain and the production public
settings because Next.js compiles `NEXT_PUBLIC_*` values into the browser
bundle. Record the production artifact digest separately so the retained
production build can be used for rollback.
