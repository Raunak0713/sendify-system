# sendify-system

The Sendify notification system, SDK, example app, and integration docs.

| Directory | Contents |
| --- | --- |
| [`sendify-dashboard`](sendify-dashboard) | Next.js dashboard, REST API, and Convex backend |
| [`sendify`](sendify) | React notification feed and server-side SDK |
| [`sendify-socket`](sendify-socket) | Socket.IO notification relay |
| [`sendify-test`](sendify-test) | Example Next.js integration |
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

## Dashboard playground relay

Set `NEXT_PUBLIC_SOCKET_SERVER_URL` before building the dashboard to the public relay
origin backed by the same environment as Convex's `SOCKET_SERVER_URL`. For example,
use the local relay's `http://localhost:5000` origin when testing locally. The
dashboard requests scoped recipient sessions through its same-origin API and uses
them to subscribe to the relay over WebSocket. Notification history remains available
when the dashboard has no public relay URL or the live connection is interrupted.
Keep `SOCKET_PUBLISHER_TOKEN` in Convex and the relay's server environment.

Recipient history requests return up to 25 notifications at a time. When a
response includes `nextCursor`, pass it as the `cursor` query parameter on the
next `POST /api/v1/get-notifications` request with the same scoped bearer token.
The React feed offers **Load older notifications** when a cursor is available.
