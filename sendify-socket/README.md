# Relay publication budget

The relay applies these process-local limits to `POST /send-notification`.

| Limit | Default |
| --- | ---: |
| Parsed JSON body | 200 KiB |
| Recipients per publication | 100 |
| Authenticated publisher requests, including invalid requests | 1,200 per 10 seconds |
| Concurrent request bodies being parsed | 64 |
| Recipient lookups admitted for each project | 600 per 10 seconds |
| Concurrent publication authorizations across the relay | 32 |
| Concurrent publication authorizations per project | 8 |

Publisher authentication runs before JSON parsing or budget use. The relay counts
recipient work once per distinct recipient in each valid publication attempt.
A project can consume only part of the authorization concurrency, leaving
capacity for other projects while relay-wide limits allow it. Each relay process
has its own publisher and project budgets.

Publisher and project limits return HTTP 429. Relay-wide concurrency limits
return HTTP 503. Both return `RELAY_OVERLOADED`, the opaque request reference,
and a `Retry-After` header with the retry delay in seconds. The dashboard outbox
honors that delay alongside its backoff and attempt limit. Durable acceptance
and recipient history remain available when the live relay declines an attempt.

## Publication diagnostics

For an authenticated publication, the relay logs the HTTP status and the opaque
`requestId` under `notification-relay-publication`. Successful responses include
aggregate offered and offline recipient counts. A repeated publication returns
and logs the original counts. A count describes the relay's routing decision.

Support staff with authorized operational log access can search by the request
reference and follow the [dispatch lookup procedure](../sendify-dashboard/convex/README.md#tracing-a-missed-notification).
Restrict the log sink to authorized operators and use its approved retention
period. Leave verbose Socket.IO and Engine.IO debug tracing disabled during
routine operation. Share only the opaque reference when escalating a request.

## Notification actions

The durable writer and the relay accept an optional action with a nonblank
`buttonText` of at most 64 characters and a matching `buttonUrl` of at most 512
characters. Destinations must be absolute HTTP or HTTPS URLs with a host and no
embedded credentials. Missing or blank values describe a notification without an
action when both fields are empty. The relay returns HTTP 400
(`INVALID_PUBLICATION`) for invalid action metadata before checking the outbox
claim or offering the notification.

Use HTTPS for clickable actions in the React SDK. The feed renders a safe label as
plain text when a stored URL fails its HTTPS or configured origin policy.
