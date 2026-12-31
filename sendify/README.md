# Sendify

A real-time notification library for React and Next.js applications.

## Installation

```bash
npm install sendify framer-motion lucide-react
```

`framer-motion` and `lucide-react` are peer dependencies and must be installed separately.

## Usage

### Server-side: Sending notifications

Import the sender from `sendify/server` in server-only code. The constructor throws in a browser context so a project key cannot be bundled into client code.

```ts
import { Sendify } from "sendify/server"

const sendify = new Sendify("your-api-key", "your-project-id")

await sendify.sendNotifications(
  ["user-id-1", "user-id-2"],
  "You have a new message!",
  "View",        // optional button text (max 2 words)
  "https://...",  // optional button URL
  { idempotencyKey: "message-512-notification" }
)
```

A successful send returns a `notificationId` and `delivery: "queued"` after the notification and its dispatch work are stored. If the result is uncertain, retry with the same payload (including recipient order) and idempotency key to recover the same notification ID. Use a new key for each new send. Keys accept 1–128 letters, digits, periods, underscores, colons, or hyphens.

A successful HTTP status with a missing or invalid acceptance response throws an error with code `INVALID_SEND_RESPONSE`. Treat it as an uncertain outcome. Older self-hosted servers can confirm acceptance with `delivery: "published"` or `delivery: "unavailable"` and a notification ID.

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

The example uses a same-origin REST proxy with `realtime={false}`, so it makes no relay connection. Forward `POST /api/v1/get-notifications` and `POST /api/v1/delete-notifications` to your Sendify API, including the request's `Authorization` header and any JSON body.

History records use `_creationTime` in Unix milliseconds. The feed also accepts ISO date strings and normalizes valid dates to UTC. A row with invalid content or a missing or invalid ID is skipped. A missing or invalid date leaves an otherwise valid row undated.

Dismissal is scoped to the recipient, not a global delete: the row is removed only after `POST /api/v1/delete-notifications` confirms the recipient-scoped dismissal. A denied or offline request keeps the row and shows a retryable message, and other recipients and projects keep their own view.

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
  userId="user-id-1"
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

### Destinations and data

| Destination | Prop | Default | Data sent |
|---|---|---|---|
| REST API | `baseUrl` | `https://sendify.100xbuild.com` | Recipient session bearer token, history cursor, dismissal notification ID |
| Relay | `socketUrl` | `https://sendify-socket.onrender.com` | Recipient session token in the connection handshake and the live notification payloads |

Self-hosting needs both endpoints: supplying only `baseUrl` or only `socketUrl` fails locally instead of falling back to the other vendor default. Pass `realtime={false}` to run against the REST endpoint alone.

## Development

```bash
npm install
npm run dev     # watch mode
npm run build   # production build
npm test        # run tests
```

### Packed browser compatibility

The SDK package gate installs the same freshly packed archive in each consumer.
It type-checks the public imports, builds the standalone React app, and opens the
feed in Chromium.

| React and React DOM | Framer Motion | Fixture profile |
|---|---|---|
| 18.0.0 | 11.0.0 | `react-18-motion-11` |
| 18.0.0 | 12.0.0 | `react-18-motion-12` |
| 19.0.0 | 11.18.2 | `react-19-motion-11` |
| 19.0.0 | 12.0.0 | `react-19-motion-12` |

React 19 uses Motion 11.18.2 because that release declares React 19 peer support.
Each consumer installs React and the DOM renderer at the same version and uses
type declarations for that React major. The Motion 12.0.0 fixture pins
`motion-dom` and `motion-utils` to 12.0.0 because newer releases in Motion's semver
ranges removed exports its bundle imports.

Run a profile from the SDK directory with
`npm run verify:consumer -- /absolute/path/to/sendify.tgz react-18-motion-11`.
Omit the profile to check the Next.js App Router and standalone React consumers.

## License

MIT
