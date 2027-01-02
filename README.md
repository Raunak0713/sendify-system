# sendify-system

The Sendify notification system, SDK, example app, and integration docs.

| Directory | Contents |
| --- | --- |
| [`sendify-dashboard`](sendify-dashboard) | Next.js dashboard, REST API, and Convex backend |
| [`sendify`](sendify) | React notification feed and server-side SDK |
| [`sendify-socket`](sendify-socket) | Socket.IO notification relay |
| [`sendify-test`](sendify-test) | Example Next.js app that runs on your computer without accounts |
| [`sendify-docs`](sendify-docs) | Mintlify integration docs |
| [`design`](design) | UI reference designs |

## Browser API origins

Set `SENDIFY_EMBED_ORIGINS` on the dashboard deployment to a comma-separated list of
the origins hosting embedded React feeds, such as `https://app.example.com,http://localhost:3001`.
Include the scheme and any non-default port. Requests from other origins receive 403.
The feed uses explicit recipient bearer sessions and omits cookies.

| Dashboard API | Allowed cross-origin browser requests |
| --- | --- |
| `/api/v1/get-notifications` | Allowlisted origins may preflight and use POST with `Authorization`. |
| `/api/v1/delete-notifications` | Allowlisted origins may preflight and use POST with `Authorization` and `Content-Type`. |
| `/api/v1/recipient-session`, `/api/v1/create-order`, `/api/v1/verify-payment` | Dashboard session requests stay same-origin. |
| `/api/v1/send-notifications` | Dashboard session requests stay same-origin. Server-side SDK callers supply a scoped send key. |
| `/api/v1/webhook` | Server-to-server requests require the provider signature. |

## Dashboard environment setup

Configure each preview, staging, and production environment with its own Clerk instance,
Convex deployment, and relay. Set `CLERK_JWT_ISSUER_DOMAIN` to the issuer of that
Clerk instance's `convex` JWT template on both Next.js and Convex. Set the Clerk
publishable and secret keys on Next.js, and point `NEXT_PUBLIC_CONVEX_URL` to
the Convex deployment origin. Set the relay's `CONVEX_URL` to that same origin
so publication and recipient authorization use the same data.

Set `NEXT_PUBLIC_SENDIFY_BILLING_ENABLED=false` before building a sandbox that
doesn't offer purchases. Billing pages keep showing usage while checkout and its
provider script stay disabled. For a billing-enabled deployment, configure the
Razorpay keys and webhook secret in Next.js and the same
`BILLING_FULFILLMENT_TOKEN` in Next.js and Convex. Align these settings before
building and starting the dashboard.

## Dashboard playground relay

Set `NEXT_PUBLIC_SOCKET_SERVER_URL` before building the dashboard to the public relay
origin backed by the same environment as Convex's `SOCKET_SERVER_URL`. For example,
use the local relay's `http://localhost:5000` origin when testing locally. The
dashboard requests scoped recipient sessions through its same-origin API and uses
them to subscribe to the relay over WebSocket. Notification history remains available
when the dashboard has no public relay URL or the live connection is interrupted.
Keep `SOCKET_PUBLISHER_TOKEN` in Convex and the relay's server environment.
Set the relay's `FRONTEND_URL` to a comma-separated list of exact HTTP(S) origins
for the dashboard and browser apps that connect to it. Include the scheme and
any non-default port. With `NODE_ENV=production`, the relay requires at least
one origin at startup. Polling and WebSocket both enforce the allowlist for
requests carrying an Origin header, and all subscriptions require a valid
recipient session. The internal publisher endpoint requires its service token
and provides no browser CORS access.

The relay validates authenticated publications before checking the durable outbox
claim. A publication accepts 1–100 recipient entries and removes exact duplicates
in first-seen order. Nonblank outbox, project, and notification IDs are limited
to 128 characters each, and recipient IDs to 256. Content must be nonblank and
at most 280 characters. An action needs both its label (up to 64
characters) and URL (up to 512). A malformed publication returns
`400 INVALID_PUBLICATION` without offering a notification.

Recipient history requests return up to 25 notifications at a time. When a
response includes `nextCursor`, pass it as the `cursor` query parameter on the
next `POST /api/v1/get-notifications` request with the same scoped bearer token.
The React feed offers **Load older notifications** when a cursor is available.

### Notification lifecycle

- **Accepted** means the notification and its dispatch work were stored.
- **Offered** means the relay emitted the event to an active authorized connection. The outbox's publication time records relay acknowledgment.
- **Received by a device** would require a separate acknowledgment from the authenticated client.
- **Read by a person** would require a separate user action recorded by the application.

The dashboard and SDK expose acceptance and feed activity. The feed badge counts available notifications, and opening the feed displays those entries.

### Recipient session lifecycle

Recipient sessions expire one hour after issuance. The relay removes the room
membership at expiration and resolves a fresh credential on every connection.
A connected session is also rechecked every 30 seconds. Revocations typically
take effect at the next recheck, with a five-second deadline for the authorization
lookup. A failed lookup closes the subscription until it can be authorized again.

When a recipient signs out or loses access, the host server can use its verified
project-owner integration to call `DELETE /api/v1/recipient-session` with
`X-Project-Id` and `X-Recipient-Session`. Send the recipient credential only to the
server. A 204 means the session is no longer valid in that project, including
when the same revoke is repeated. History and new connections verify the
revocation immediately against Convex. The SDK asks its session provider again
when the relay disconnects, so the provider should issue replacements only while
the host's recipient authorization is still valid.
