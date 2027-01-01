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
