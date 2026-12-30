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
