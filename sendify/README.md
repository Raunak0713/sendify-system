# Sendify

A real-time notification library for React and Next.js applications.

## Installation

```bash
npm install sendify framer-motion@12 lucide-react@0.477.0
```

`framer-motion` and `lucide-react` are peer dependencies. Keep their versions in the command, because their newest releases are outside the range that Sendify is tested with.

Version 1.20.58 on npm has no `sendify/client` or `sendify/server`. Until a newer version is on npm, [build the package](#development) and install the tarball in place of `sendify`:

```bash
npm install /tmp/sendify-1.20.58.tgz framer-motion@12 lucide-react@0.477.0
```

| Import from | Contains | Use it in |
| --- | --- | --- |
| `sendify/server` | The sender and its types | Server code only |
| `sendify/client` | The feed and its types | React client components |
| `sendify` | Both. React Server Components get only the sender. | Existing code. Prefer the two above. |

## Supported versions

| Package | Accepted range |
| --- | --- |
| Node.js | `^22.12.0 \|\| ^24.0.0 \|\| ^26.0.0` |
| `react` and `react-dom` | `^18.0.0 \|\| ^19.0.0` |
| `framer-motion` | `^11.0.0 \|\| ^12.0.0` |
| `lucide-react` | `^0.477.0` |
| `next` | 15.5 with the App Router is tested. The package doesn't enforce it. |

[Development](#development) lists the exact combinations that the package is tested with.

Use Node.js 22.12.0 or later on the 22 line, or Node.js 24 or 26 for the server sender. It uses Node's native `fetch`. Run `npm run verify:runtime -- /path/to/sendify.tgz` to exercise the installed sender in ESM and CommonJS against a synthetic loopback HTTP endpoint. The runtime CI job checks the minimum Node version and the current 24 and 26 releases. See the [Node.js release schedule](https://github.com/nodejs/Release/blob/main/schedule.json).

The browser feed targets ES2022 and requires `fetch`, URL, and WebSocket support for live updates. The release gate validates Chromium with the Next.js and standalone React browser fixtures. Other engines are outside the automated browser support policy. The fixture logs the browser engine and version used for each run.

## Usage

### Server-side: Sending notifications

Import the sender from `sendify/server` in server-only code. The constructor throws in a browser context so a project key cannot be bundled into client code.

```ts
import { Sendify } from "sendify/server"

// Keep the key on the server. Use a separate project and key for testing.
const sendify = new Sendify(process.env.SENDIFY_API_KEY!, process.env.SENDIFY_PROJECT_ID!)

await sendify.sendNotifications(
  ["acct_7k2m9x", "acct_4q8r1t"],            // opaque account IDs, never emails or names
  "You have a new message",                  // no message text, because screens are shared
  "View",                                    // optional button text
  "https://app.example.com/messages/512",    // optional page that checks who is signed in
  { idempotencyKey: "message-512-notification" }
)
```

A successful send returns a `notificationId` and `delivery: "queued"` after the notification and its dispatch work are stored. If the result is uncertain, retry with the same payload (including recipient order) and idempotency key to recover the same notification ID. Use a new key for each new send. Keys accept 1–128 letters, digits, periods, underscores, colons, or hyphens.

The returned `SendNotificationResult` includes an opaque acceptance `requestId` when the endpoint supplies one. Replaying the same intent returns the original acceptance reference. For errors, `SendifySendError` from `sendify/server` exposes a safe `code`, the HTTP `status` and attempt `requestId` when available, and `outcome` and `retry` fields callers can branch on.

| Error code | Recovery |
|---|---|
| `INVALID_SEND`, `UNAUTHORIZED`, `SEND_LIMIT`, `IDEMPOTENCY_CONFLICT`, `SEND_REJECTED` | The attempt was rejected. Fix the request, credentials, quota, or intent before sending again. |
| `RATE_LIMIT` | Wait at least `retryAfterSeconds` when supplied before resubmitting. |
| `SEND_ACCEPTANCE_UNAVAILABLE`, `SEND_NETWORK_ERROR`, `INVALID_SEND_RESPONSE` | If `outcome` is `"unknown"`, retry only with the original idempotency key and payload. |
| `SEND_TIMEOUT`, `SEND_ABORTED` | Apply the same rule for an unknown outcome. If cancellation happened before the request started, the error reports `outcome: "not_sent"` and `retry: "allowed"`. |

The SDK makes one send attempt with a 15-second deadline, including its acknowledgment body. Pass `{ signal: controller.signal }` as the fifth argument to cancel. When an unknown outcome has no original idempotency key, verify the result in project history before considering another send.

### Client-side: Displaying notifications

```tsx
"use client"

import { useCallback } from "react"
import { NotificationFeed } from "sendify/client"
import type { RecipientSessionProvider } from "sendify/client"

function App({ userId, projectId }: { userId: string; projectId: string }) {
  const getRecipientSession = useCallback<RecipientSessionProvider>(async () => {
    const response = await fetch("/api/notification-session", {
      method: "POST",
      cache: "no-store",
    })
    return response.ok ? response.json() : null
  }, [userId, projectId])

  return (
    <NotificationFeed
      userId={userId}
      projectId={projectId}
      getRecipientSession={getRecipientSession}
      baseUrl=""
      realtime={false}
    />
  )
}
```

Implement `/api/notification-session` on your backend. Verify the host's signed-in user, determine the authorized project and recipient there, and use your authorized Sendify project-owner integration to issue a session through `POST /api/v1/recipient-session`. Return `{ recipientSession, expiresAt }` with `Cache-Control: no-store`, where `expiresAt` is Unix time in milliseconds. Keep the project send key and issuer credentials on the server.

The example uses a same-origin REST proxy with `realtime={false}`, so it makes no relay connection. Forward `POST /api/v1/get-notifications` and `POST /api/v1/delete-notifications` to your Sendify API, including the query string (especially the history `cursor`), the request's `Authorization` header, and any JSON body.

History returns `{ success: true, notifications, nextCursor? }`. Each row uses `_id`, `content`, optional action fields, and an optional `_creationTime` in Unix milliseconds. The SDK normalizes valid timestamps, including legacy ISO date strings, to UTC. Missing or invalid dates are omitted from otherwise valid rows. Rows with invalid IDs or content are skipped when other usable rows exist. An unsuccessful envelope or a nonempty page with no usable rows shows a retry and keeps the last loaded rows. A successful empty array shows the empty state. Live offers carry the same persisted creation time as the matching history row. The feed orders available history and live notifications by persisted creation time, newest first, then by descending notification ID for ties. Records without a usable server date appear after dated rows. When you scroll into the list, incoming rows preserve the current reading position.

The Sendify API returns up to 25 history rows per page. The SDK requests older pages only when you select **Load older notifications**. Reconnection reads up to four pages to find overlapping history, keeping already loaded older rows when they connect to the new results. If the gap exceeds that limit, the feed shows the latest recovered pages and offers the next cursor. The feed keeps at most 200 rows in memory. If you continue paging beyond that window, use **Back to newest notifications** to resume the live view. A reconnect while browsing older notifications also reloads the latest history. The bell count reflects the current cached rows.

A send queues each distinct recipient once, and a live dispatch retry keeps the original notification ID. While that ID is in the feed, another offer updates the existing row without increasing the bell count or announcing another arrival. Tabs and devices apply this rule independently within the authorized project and recipient.

Each recipient HTTP operation, including session lookup and response decoding, has a 15-second deadline. History timeouts keep the last loaded rows and offer a retry. If a dismissal confirmation times out, refresh the feed to check its outcome. Superseded reads and requests from inactive feeds are canceled. The SDK also stops waiting for a stalled host session provider so a later attempt can request a fresh session.

The feed shows live connection status when realtime is enabled. It waits for the relay to authorize the subscription, join the recipient room, and acknowledge the connection. After acknowledgment, it shows syncing until the latest durable history window is reconciled. Older history can still be available through the feed's load control. A temporary network or subscription service outage shows an offline status and a reconnect control. The relay signals session expiry so the SDK can attempt renewal. If renewal is unavailable, the feed prompts the recipient to sign in and reconnect. Recovery uses a single status announcement region.

Dismissal is scoped to the recipient, not a global delete: the row is removed only after `POST /api/v1/delete-notifications` confirms the recipient-scoped dismissal. A denied or offline request keeps the row and shows a retryable message, and other recipients and projects keep their own view.

Every dismiss button and action link names its notification for screen readers, such as “View: Order 41 shipped (opens in a new tab)”. Action links always open a new tab and show an external-link icon.

Each authorized tab or device for the same project and recipient can receive live offers independently. The bell count is local to the current feed window. A successful dismissal updates that feed and the recipient’s durable history. Other tabs and devices reflect the dismissal when they next reload or reconcile their history.

The feed requests a session when it mounts, when the current session expires, and when the live connection reconnects. If Sendify rejects a session, the feed retries once with a fresh session. If the provider returns `null` or Sendify rejects the replacement, the feed clears its private notifications and displays a retryable session message. Unmount the feed or remove `getRecipientSession` on sign-out. Keep the provider callback stable while the project and user are unchanged. Render with `enabled={false}` while consent or sign-in is pending: the feed then makes no history or relay requests until `enabled` becomes `true`.

### Configuration

Both the server and client accept a custom API base URL for self-hosting:

```ts
// Server-side
const sendify = new Sendify("api-key", "project-id", {
  baseUrl: "https://your-selfhosted-instance.com"
})

// Local development against a loopback host
const local = new Sendify("api-key", "project-id", {
  baseUrl: "http://127.0.0.1:8787",
  allowInsecureLoopback: true
})

// Client-side
<NotificationFeed
  userId="acct_7k2m9x"
  getRecipientSession={getRecipientSession}
  baseUrl="https://your-selfhosted-instance.com"
  socketUrl="https://your-websocket-instance.com"
/>
```

`baseUrl` must be an absolute HTTPS URL without credentials, fragments, or a query string. Plain HTTP is only accepted for `localhost`, `127.0.0.1`, and `[::1]` when `allowInsecureLoopback` is set.

For cross-origin self-hosting, allow your application's origin and the `Authorization` and `Content-Type` headers on the REST endpoint, and allow the application's origin on the relay. A same-origin REST proxy can also forward the recipient's bearer credential to Sendify.

## API

### `Sendify`

| Method | Params | Description |
|---|---|---|
| `sendNotifications(userIds, content, buttonText?, buttonUrl?, options?)` | `string[]`, `string`, `string?`, `string?`, `SendNotificationOptions?` | Queues a notification to one or more users |

### `NotificationFeed` Props

| Prop | Type | Default | Description |
|---|---|---|---|
| `userId` | `string` | required | Host user ID used to reset feed state when the user changes |
| `projectId` | `string` | none | Host project ID used to reset feed state when the project changes |
| `getRecipientSession` | `RecipientSessionProvider` | none | Stable async callback returning the active recipient session or `null` when unavailable |
| `align` | `"start" \| "center" \| "end"` | `"center"` | Horizontal alignment of the popover card |
| `theme` | `"light" \| "dark"` | `"dark"` | Color theme |
| `baseUrl` | `string` | `https://sendify.100xbuild.com` | Custom REST API URL for self-hosting |
| `socketUrl` | `string` | `https://sendify-socket.onrender.com` | Custom WebSocket URL for self-hosting |
| `realtime` | `boolean` | `true` | Set `false` for a history-only feed with no relay connection |
| `enabled` | `boolean` | `true` | Set `false` to suspend history and relay traffic until the host is ready |
| `allowedActionOrigins` | `string[]` | any HTTPS origin | Restrict notification action links to the listed HTTPS origins |
| `messages` | `Partial<NotificationFeedMessages>` | English text | Replaces any of the feed's visible and screen reader text |
| `onError` | `(error: NotificationFeedError) => void` | none | Receives a safe code when a feed request fails |

### Types

Import `NotificationFeedProps` to type a wrapper, so your component keeps up with the feed's options.

```tsx
import { NotificationFeed, type NotificationFeedProps } from "sendify/client"

export function AppFeed(props: Omit<NotificationFeedProps, "getRecipientSession">) {
  return <NotificationFeed {...props} getRecipientSession={getRecipientSession} />
}
```

Every type exported from `sendify`, `sendify/client`, and `sendify/server` is public. A release that removes one, removes or renames a field, or makes an optional prop required is a major version. New optional props, new messages, and new error codes can arrive in a minor version, so handle an unknown code. Don't import from `sendify/dist`, because those files can change in any release.

### Errors and logs

The feed shows one of a fixed set of messages when a request fails. It never shows or logs caught error text, server responses, session tokens, URLs, or notification text, and it writes nothing to the browser console.

To record failures yourself, pass `onError`. It receives only these fields:

| Field | Value |
|---|---|
| `code` | `sessionUnavailable`, `historyFailed`, `historyTimedOut`, `olderHistoryFailed`, `olderHistoryTimedOut`, `dismissalFailed`, or `dismissalTimedOut` |
| `status` | HTTP status, when the API answered |
| `requestId` | Reference that matches the API's own log entry, when it supplied one |

For a feed on another origin, the browser hides `requestId` unless the API sends `Access-Control-Expose-Headers: X-Request-Id`. The Sendify API does. Server sends follow the same rule: `SendifySendError` carries a fixed message, and never the response body or the original error.

### Translating the feed

Pass `messages` to replace the feed's English text. Any message you leave out keeps its English default, so cover every key before you ship a language.

```tsx
import { NotificationFeed, type NotificationFeedMessages } from "sendify/client"

// Keep this outside the component so the feed doesn't rebuild its text on every render.
const plurals = new Intl.PluralRules("pl")
const nouns = { zero: "powiadomień", one: "powiadomienie", two: "powiadomienia", few: "powiadomienia", many: "powiadomień", other: "powiadomienia" }

const polish: Partial<NotificationFeedMessages> = {
  title: "Powiadomienia",
  bell: (count) => `Powiadomienia (${count} ${nouns[plurals.select(count)]})`,
  dismiss: ({ content }) => `Odrzuć powiadomienie: ${content}`,
  openAction: ({ label, content }) => `${label}: ${content} (otwiera się w nowej karcie)`,
}

<NotificationFeed messages={polish} /* … */ />
```

| Messages | Where they appear |
|---|---|
| `title`, `bell(count)`, `badge(count)`, `close`, `listRegion` | Bell and panel |
| `loading`, `emptyTitle`, `emptyDescription`, `errorTitle`, `retry`, `retryLabel` | Loading, empty, and error states |
| `dismiss({ content })`, `openAction({ label, content })` | Accessible names of row controls. Start `openAction` with `label`, which is the visible text |
| `sentAt({ date, now })` | How long ago each notification was sent, such as `2 min ago` |
| `newArrival` | Read by screen readers before a notification that arrived since the panel was last closed |
| `loadOlder`, `loadingOlder`, `backToNewest` | History controls |
| `arrivals(count)`, `arrivalsRegion`, `connectionRegion` | Screen reader announcements |
| `liveConnecting`, `liveSynchronizing`, `liveOn`, `liveOffline`, `liveExpired`, `reconnect` | Live connection status. Only `liveOffline`, `liveExpired`, and `reconnect` are visible. Screen readers can read the others |
| `sessionUnavailable`, `historyFailed`, `historyTimedOut`, `olderHistoryFailed`, `olderHistoryTimedOut`, `dismissalFailed`, `dismissalTimedOut` | Errors |
| `footer` | Footer text, with `{brand}` where the Sendify name goes |

Messages that take a `count` are functions, so use `Intl.PluralRules` for languages with more than two plural forms. The defaults use one form for 1 and another for every other number. The badge shows `9+` above 9 by default.

The feed follows the text direction of the element around it. In a `dir="rtl"` page, `align="start"` lines the panel up with the bell's right edge, and the badge and row controls switch sides. Notification text and action labels come from your sends, so translate those before sending.

### Destinations and data

| From | To | Set with | Default | What crosses |
|---|---|---|---|---|
| Your server | REST API | The sender's `baseUrl` | `https://sendify.100xbuild.com` | Send key, project ID, recipient IDs, notification text, button text and link, and idempotency key |
| The feed | Your server | `getRecipientSession` | None | Whatever your callback sends. Your server returns the recipient session and its expiry. |
| The feed | REST API | `baseUrl` | `https://sendify.100xbuild.com` | Recipient session, history cursor, and the ID of a dismissed notification. History comes back. |
| The feed | Relay | `socketUrl` | `https://sendify-socket.onrender.com` | Recipient session. New notifications come back. |

The feed uses `userId` and `projectId` only inside the page, to reset itself when they change. It doesn't send them or save anything in the browser.

| When | What the feed does |
|---|---|
| It mounts | Requests a session, loads the newest notifications, and connects to the relay. This happens before anyone opens the panel. To wait for sign-in or consent, pass `enabled={false}` or don't render it. |
| A notification is dismissed | Sends that notification's ID. It leaves this recipient's inbox for good. Its text stays in the project's history until it expires. |
| The user signs out | Nothing by itself. Unmount the feed or remove `getRecipientSession`, which clears its notifications and closes the relay connection. The session stays valid until it expires, up to an hour. To end it sooner, have your server revoke it. |

Before you use customer data:

- Identify each recipient with an opaque ID that belongs to this project, such as your account table's primary key. Don't use an email address, phone number, or name, and don't reuse an ID that other services know.
- Write text that is safe on a shared screen, and link to a page that checks who is signed in. Keep tokens, one-time codes, and health or payment details out of text, links, and idempotency keys.
- Set `baseUrl` and `socketUrl` explicitly in each environment, and give testing its own project, key, and made-up recipients. Otherwise a test build sends to the hosted service.
- Notification text is deleted 90 days after the send, and a recipient ID 30 days after the last send to it. [Stored data and retention](https://github.com/Raunak0713/sendify-system/blob/main/sendify-docs/data.mdx) has every period and how to delete data sooner.

Self-hosting needs both endpoints: supplying only `baseUrl` or only `socketUrl` fails locally instead of falling back to the other vendor default. Pass `realtime={false}` to run against the REST endpoint alone.

## Development

Use a supported Node.js version. From this folder, install the locked tools, check your change, and pack it:

```bash
npm ci --legacy-peer-deps
npm run typecheck
npm test
npm run build
npm pack --ignore-scripts --pack-destination /tmp
```

Keep `--legacy-peer-deps`, because the workflows install with it. `npm run dev` rebuilds while you edit. Tests run in a random order. To repeat an order, pass the seed that a failed run printed: `npm test -- --sequence.seed=<seed>`.

Watch mode and release builds share `tsup.config.ts`, so `npm run dev` writes the same files that a release packs. It rebuilds when a file in `src` changes and never publishes. `npm run verify:watch` checks both from a clean copy.

The SDK package gate installs a fresh tarball and opens the widget in Chromium. It covers Next.js App Router and these standalone React combinations. React DOM uses the same version as React, and the type packages match the React major.

| Fixture | React | Framer Motion |
| --- | --- | --- |
| `react18-motion11` | 18.0.0 | 11.0.0 |
| `react18-motion12` | 18.0.0 | 12.0.0 |
| `react19-motion11` | 19.0.0 | 11.18.2 |
| `react19-motion12` | 19.0.0 | 12.0.0 |
| `react18-motion11-current` | 18.3.1 | 11.18.2 |
| `react18-motion12-current` | 18.3.1 | 12.43.0 |
| `react19-motion11-current` | 19.3.1 | 11.18.2 |
| `react19-motion12-current` | 19.3.1 | 12.43.0 |

Motion 11.0.0 declares React 18 peers. Motion 11.18.2 declares React 19 peer support. A fresh install of Motion 12.0.0 can select a newer `motion-dom` through its transitive range and fail to bundle because `isBezierDefinition` is missing. The two Motion 12.0.0 fixtures pin `motion-dom` and `motion-utils` to 12.0.0. The current profiles test the newest versions pinned for each major without overrides. The Next.js fixture uses Motion 12.40.0 without overrides.

To run a profile locally, set `SDK_CHROMIUM_EXECUTABLE_PATH` to a local Chromium executable and run `npm run verify:consumer -- react react18-motion11` from this directory. Run `npm run verify:consumer -- next` for the App Router fixture. Both also compile the sending and display examples in this file against the installed package.

The package gate shares one checked tarball across its installed consumers. It accepts only the manifest's compiled targets and required package metadata. The standalone React fixtures report and enforce separate gzip budgets for the sender and feed. The feed budget includes animation, icons, and Socket.IO, with React and React DOM supplied by the host. Review intentional budget increases alongside the measured change.

## SDK releases

Choose the increase from the last stable version before staging. Use `major` for incompatible changes to the public API, supported imports, or supported runtime ranges. Use `minor` for backwards-compatible features and `patch` for backwards-compatible fixes.

```bash
npm version major --no-git-tag-version # substitute minor or patch for compatible changes
git add package.json package-lock.json
git commit -m "Prepare SDK <version>"
```

The SDK release maintainer owns transport and React peer upgrades with the relay maintainer. Review advisory updates and compatible dependency releases at least monthly and before every release. Run the package and runtime gates for peer range or transport updates.

Stage from that clean commit with `npm ci --legacy-peer-deps --no-audit` completed in `sendify/`, `sendify-socket/`, and `sendify-dashboard/`. Use the Playwright Chromium binary or set `SDK_CHROMIUM_EXECUTABLE_PATH` to a local Chromium executable. Set `SDK_AUDIT_REGISTRY` to the absolute HTTP(S) URL of the npm audit registry approved to receive the lockfile package names and versions.

```bash
npm run release:stage -- /tmp/sendify-release
```

Staging runs type checks and tests, builds one fresh tarball, checks every package target, and runs the Next.js and React peer matrix against those exact bytes. Keep the tarball and `release.json` together for review. The record identifies the source revision, version, and SHA-256. It includes the resolved SDK, relay, and consumer lockfiles and their dependency audit reports, every tested consumer's Chromium version, and the packed Chromium fixture's live Socket.IO relay result using the Next consumer's dependency graph with client and server versions.

Resolve audit findings before staging. A release maintainer can record a temporary exception in `dependency-exceptions.json` with its `scope` (`sdk`, `relay`, `next`, or a standalone profile name), exact advisory URL (`advisory`), `reason`, and `expiresOn` date (UTC, `YYYY-MM-DD`). Staging stops on unapproved findings or when any exception reaches its expiry date.

Publish from GitHub Actions, so npm attaches a provenance statement that links the package to its commit and workflow run. The **SDK release** workflow does both steps, and neither runs by itself:

1. Run it from `main` with no inputs. It stages the commit and keeps the tarball and `release.json` with the run. The run's summary shows the SHA-256.

   ```bash
   gh workflow run sdk-release.yml
   ```

2. Review the record, then run it again with that run's ID and SHA-256. It publishes those exact bytes under the npm `candidate` tag. Stable installs continue to use `latest`. Don't merge to `main` in between, because the workflow refuses an archive that was staged from another commit.

   ```bash
   gh workflow run sdk-release.yml -f staged_run=<run ID from its address> -f sha256=<reviewed-sha256>
   ```

The run keeps `publication.json`, which names the publisher, the run, the source commit, and the SHA-256. Keep it with `release.json`.

npm has to trust the workflow once. Right before the first release, a maintainer of the npm package opens its settings on npmjs.com, adds a GitHub Actions [trusted publisher](https://docs.npmjs.com/trusted-publishers) for `Raunak0713/sendify-system` with the workflow file `sdk-release.yml`, and allows `npm publish`. A new trusted publisher expires unless it publishes within 2 days. After it works, turn on **Require two-factor authentication and disallow tokens** under **Publishing access**.

If GitHub Actions is unavailable, a maintainer can publish a staged tarball from their own computer. That release has no provenance, and `publication.json` names their npm account.

```bash
npm run release:publish -- /tmp/sendify-release <reviewed-sha256>
```

After confirming the candidate, promote the same version. Promotion verifies the registry's candidate version and integrity before moving `latest`. Save the promotion output with the release record for the version and revision audit trail.

```bash
npm run release:promote -- /tmp/sendify-release <reviewed-sha256>
```

## Support

Report a problem in [GitHub Issues](https://github.com/Raunak0713/sendify-system/issues). The source is in the [`sendify` folder](https://github.com/Raunak0713/sendify-system/tree/main/sendify) of the same repository.

## License

MIT
