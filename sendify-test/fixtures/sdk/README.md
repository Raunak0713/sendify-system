# SDK constructor fixture

From `sendify-test`, run `npm ci --legacy-peer-deps`, `npm run typecheck`, and
`npm run test:sdk-server` with Node.js 24. The constructor test uses synthetic
configuration and checks that initialization makes no network calls.

The demo lockfile pins the published SDK. Its constructor is available at the
package root. The CI candidate lane installs a fresh archive from the SDK
workspace and also checks the candidate’s separate `sendify/server` and
`sendify/client` exports. The fixture runs in Node.js outside the Convex-backed
demo app.
