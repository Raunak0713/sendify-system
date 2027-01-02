# Sendify relay

## Relay verification

From the repository root with Node.js 24, install the locked dependencies and
run the same gate as the Dashboard send contract workflow.

```sh
npm --prefix sendify-socket ci --legacy-peer-deps &&
  SKIP_INSTALL_SIMPLE_GIT_HOOKS=1 npm --prefix sendify-dashboard ci --legacy-peer-deps &&
  npm --prefix sendify-socket test
```

For an existing install, run `npm test` from `sendify-socket`. The gate removes the
previous build, compiles the relay, and checks the publication contract. It then
starts the compiled executable with a loopback stand-in for Convex and verifies
readiness, one live publication, drain behavior, and a clean exit. A capacity
check and the dashboard's Socket.IO contract test for live offers and independent
recipient connections follow. Every fixture binds to an ephemeral loopback port.

The relay supports Node.js 22.12 or later on the 22 line, 24, and 26.

## Publication format

Publications and live events carry `schemaVersion`. The current version is `1`.
[`tests/fixtures/contract.json`](tests/fixtures/contract.json) holds one example of
each supported publication, the live event, the success response, and every error.
The relay, dashboard, and SDK test suites all read that file, so a change that only
one side makes fails a test.

| Publication field | Required | Notes |
| --- | --- | --- |
| `schemaVersion` | No | `1`. A publication without it is read as version 1. |
| `outboxId`, `attempt`, `projectId`, `notificationId` | Yes | Identify the outbox claim that Convex authorizes. |
| `userIds`, `content` | Yes | Recipients and message text. |
| `timestamp`, `buttonText`, `buttonUrl` | No | Both button fields or neither. |

The `new-notification` event carries `schemaVersion`, `notificationId`, `content`, and
the optional fields. It never carries recipient or outbox details. A success
response has `message`, `notificationId`, and `routing`. See
[Publication failures](#publication-failures) for errors.

### Supported versions

| Component | Works with this relay |
| --- | --- |
| Convex dispatcher that sends version 1 | Yes |
| Convex dispatcher released before versioning | Yes, as version 1 |
| A dispatcher that sends a newer version | No. The relay returns `400 INVALID_PUBLICATION`, and the outbox doesn't retry it. The notification stays in history. |
| SDK with `sendify/client` | Yes. It ignores event fields it doesn't know, including `schemaVersion`. |
| SDK from npm, 1.20.58 and earlier | No. It connects without a recipient session, which the relay refuses. |

### Change the format

- **Add an optional field** without changing the version. Older SDKs ignore it in an
  event, and an older relay drops it from a publication. Convex rejects a
  publication argument it doesn't know, so release Convex first, with the field
  optional in `authorizePublication`, and then the relay.
- **Remove a field, make one required, or change its meaning** only in a new
  publication version:
  1. Add the new format to `contract.json` and keep the old one.
  2. Release a relay that accepts both versions.
  3. Release the Convex dispatcher that sends the new one.
  4. Remove the old version in a later release, after the outbox has no work from
     the old dispatcher. Retries end within minutes.
- **Never change `new-notification` incompatibly.** Customers upgrade the SDK on
  their own schedule, and it doesn't check the event's version. Add a second event
  name, send both, and keep the old one while any supported SDK listens for it.

To roll back, reverse the order: first the Convex dispatcher, then the relay.

## Health and shutdown

| Endpoint | Response |
| --- | --- |
| `GET /livez` | `200` while the process can answer requests, with the running `version` and `revision`. |
| `GET /readyz` | `200` when the relay accepts work. `503` once shutdown starts. |

On `SIGTERM` or `SIGINT` the relay fails readiness, refuses new publications and
subscriptions with a retryable error, and waits up to 5 seconds for publications
it already admitted. It then closes the connections at the transport, so clients
reconnect with backoff and recover missed notifications from history. The process
exits within 10 seconds.

## Build and deploy

These settings are the same in every environment. The values that differ are under
[Bootstrap configuration](#bootstrap-configuration).

| Setting | Value |
| --- | --- |
| Runtime | The Node.js version in [`.node-version`](.node-version) |
| Build | `npm ci --legacy-peer-deps && npm run build`, from `package-lock.json` |
| Start | `node dist/server.js` |
| Readiness check | `GET /readyz` |
| Instances | One, or several with a shared Redis server. See [More than one relay](#more-than-one-relay). |
| Time between `SIGTERM` and a forced stop | At least 10 seconds |

### Release archive

The **Relay release** workflow runs when the relay changes. It packages the commit
with its compiled code, production dependencies, and a `release.json` that records the
version, commit, runtime, and lockfile digest. It then starts the relay from that
archive, publishes once, stops it, and uploads the archive as
`sendify-relay-<commit>`. GitHub keeps it for 90 days. To make the same archive from
any commit, check it out with that Node.js version and run:

```sh
npm run release:package -- /tmp/relay-release
npm run release:verify -- /tmp/relay-release/sendify-relay-<commit>.tar.gz
```

### Deploy a release

1. Choose a commit on `main` whose **Relay release** and **Dashboard send contract**
   workflows passed. Check the [release order](#change-the-format) if the publication
   format changed.
2. Write down the revision that `GET /livez` returns now. That is the release to go
   back to.
3. Deploy the commit.
   - On a host that runs files, check the archive against its `.sha256` file, extract
     it into a new directory, and start it with the settings above. Keep the previous
     directory.
   - On a host that builds from Git, such as Render, set the root directory to
     `sendify-socket` and use the build and start commands above. Deploy that exact
     commit and leave automatic deploys off. Set `NODE_VERSION` to the value in
     `.node-version` if the host doesn't read the file.
4. Wait for `GET /readyz` to return `200`, and confirm that `GET /livez` returns the
   commit you deployed. `unknown` means that the host supplied neither a
   `release.json` nor `RENDER_GIT_COMMIT`.
5. [Confirm recovery](RUNBOOK.md#confirm-recovery) with a synthetic recipient.

To go back, follow [Bad release](RUNBOOK.md#bad-release).

See [Relay recovery](RUNBOOK.md) for outages, rollbacks, and the replacement drill.

## More than one relay

One relay needs no other service. Several relays need a shared Redis server, set as
`REDIS_URL` on each of them. Without it, each relay reaches only its own connections.

Each connection joins a room for its verified project and recipient on the relay it
reached. A relay that receives a publication offers it to its own connections and sends
it to the others over Redis publish/subscribe. Each of them offers it to its connections
and answers with the recipients it reached. The response counts a recipient once, however
many relays they are connected to.

Every relay remembers the notifications it offered in the last 10 minutes, so a retry can
go to any relay without showing a notification twice. Budgets and limits still apply to
each relay separately.

`tests/multiple-relays.test.cjs` checks this with three relays, and the same contract with
one. It uses a small stand-in for Redis, or a real server when `REDIS_TEST_URL` is set.

### When to add a relay

Start with one. It is checked with 900 connections and the
[largest burst its limits admit](#measured-capacity). Add a relay when `event_loop_slow`
continues under normal traffic, when `RELAY_OVERLOADED` is frequent, or when deployments
must not interrupt live updates. Every relay still receives every publication, so more
relays spread connections and delivery work, not publication volume.

### Redis

| Setting | Requirement |
| --- | --- |
| Server | One Redis or Valkey primary, version 6 or later. Redis Cluster isn't supported, because it counts subscribers on one node only. |
| Access | Private. Anyone who can publish to it can show a notification to any connected recipient. Use `rediss://` and a password when traffic leaves a private network. |
| Data | None is stored. Notification text and recipient IDs pass through while a publication is offered. Persistence and eviction settings don't matter. |
| Sharing | Environments can share a server. Channel names include the Convex origin. |
| `tcp-keepalive` | 60 seconds. Redis waits this long before it forgets a relay whose host vanished. |

### Load balancer

The SDK opens one WebSocket. If that fails, it falls back to long polling, which is many
HTTP requests that must all reach the same relay.

| Setting | One relay | Several relays |
| --- | --- | --- |
| WebSocket upgrades | On | On |
| Affinity | None | None for WebSockets. Long polling needs affinity by client address. Cookie affinity doesn't work, because the SDK sends no credentials to the relay. |
| Idle timeout | Over 30 seconds | Over 30 seconds. The relay pings every 25 seconds and closes a connection that doesn't answer within 20. |
| Health check | `GET /readyz` | `GET /readyz`. Stop sending new connections to a relay that returns `503`. |
| `POST /send-notification` | Any route to the relay | Any relay, without affinity |

Two profiles are supported with several relays:

- **Without affinity**, as on Render, which assigns each WebSocket connection to a random
  instance. Browsers on networks that block WebSockets get no live updates. Their feed
  says so and still loads history.
- **With affinity by client address**, such as nginx `ip_hash`. Those browsers use long polling.

`tests/load-balancer.test.cjs` runs both profiles with two relays. It covers the
handshake, the upgrade, the fallback, idle time, and a removed relay. The dashboard's
`tests/sdk-load-balancer.integration.test.tsx` does the same with the SDK's feed. Before
using another load balancer, repeat those steps on a staging copy of it.

### When Redis or a relay fails

| Failure | What happens | Recovery |
| --- | --- | --- |
| Redis is unreachable when a relay starts | The relay exits after 10 seconds without listening. | The host restarts it. |
| Redis becomes unreachable | Relays stay ready and keep their connections. A publication reaches only the connections of the relay that received it, and returns the retryable `RELAY_UNAVAILABLE`. The outbox retries it. Each relay logs `notification-relay-peers` with the state `disconnected`. | Relays reconnect within about 2 seconds of Redis returning, and replace a connection that stops answering within 20 seconds. A relay that missed offers then closes its connections, so clients reconnect and read history. This raises `connection_churn` once. |
| A relay stops or crashes | Its clients reconnect to another relay and read history. Other recipients aren't affected. | None needed. |
| A relay's host vanishes without closing its connections | Other recipients still get live events. Publications return `RELAY_UNAVAILABLE` after 1 second, because one relay doesn't answer. | Ends when Redis drops the dead connection. |

`tests/redis-interruption.test.cjs` covers a closed and a silent Redis connection, and a
start without Redis. `tests/rolling-restart.test.cjs` is the release gate for several
relays. It replaces two compiled relays one at a time behind a load balancer while
notifications are sent, and crashes one. The **Dashboard send contract** workflow runs
both with a real Redis server. To do the same locally:

```sh
REDIS_TEST_URL=redis://127.0.0.1:6379 npm test
```

## Publication budget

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

### Measured capacity

`tests/capacity.test.cjs` sends the largest burst these limits admit for four
projects at once: 24 publications to 100 recipients each, with two connections
per recipient, or 4,800 live events. Another 50 recipients connect during the burst.
The check fails when a measurement exceeds its target.

| Measurement | Target |
| --- | ---: |
| Publication response, 95th percentile | 1,000 ms |
| New connection, 95th percentile | 1,000 ms |
| Relay event-loop delay, 99th percentile | 250 ms |

The targets cover one relay process on a development machine or CI runner with a
local Convex stand-in. Measure the deployed relay before raising a limit. The
check also confirms that the next publication over a project's budget receives the
documented `429`.

### Benchmark

`npm run benchmark` takes about 45 seconds. It changes the number of connections, the
fan-out, and the churn one at a time, with 5 publications a second. Every client,
recipient, and notification is synthetic, and it uses only the local machine. It fails
when an event isn't delivered or a result is over its ceiling.

| Measurement | Ceiling |
| --- | ---: |
| Event delivery and publication response, 95th percentile | 250 ms |
| New connection, 95th percentile | 500 ms |
| Relay event-loop delay, 99th percentile | 100 ms |
| CPU, of one core | 80% |
| Memory | 400 MB |

Results on 2027-01-02, Apple M2 with Node.js 26:

| Scenario | Connections | Fan-out | New connections/s | Delivery p95 | Event loop p99 | CPU | Memory |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline | 900 | 20 | 0 | 7 ms | 2 ms | 4% | 136 MB |
| Fewer connections | 300 | 20 | 0 | 9 ms | 2 ms | 5% | 84 MB |
| More connections | 1,800 | 20 | 0 | 7 ms | 1 ms | 6% | 182 MB |
| Single recipient | 900 | 1 | 0 | 5 ms | 1 ms | 3% | 124 MB |
| Largest fan-out | 900 | 100 | 0 | 10 ms | 4 ms | 7% | 143 MB |
| Moderate churn | 900 | 20 | 20 | 9 ms | 2 ms | 9% | 133 MB |
| Heavy churn | 900 | 20 | 60 | 7 ms | 2 ms | 17% | 145 MB |

The **Relay release** workflow repeats it and writes the table to the run's summary. These
numbers exclude the network, TLS, and Convex, so don't publish them as service targets.
To size a host, run the benchmark on a staging copy of it, never on the one that serves
customers.

## Slow connections

Live events carry the full notification. At most 64 events can wait for one
connection's network. When another event arrives for a connection at that limit,
the relay discards the waiting events and closes the connection. Other
connections are unaffected. The client reconnects with backoff and loads what it
missed from history, which the send stored before the relay was called. The
closed connection doesn't count as offered.

`tests/slow-client.test.cjs` stops one client from reading while another keeps
receiving, and checks the limit, the other client's delay, and the reconnection.

## Publication diagnostics

For an authenticated publication, the relay logs the service version, the HTTP
status, the outcome, the duration in milliseconds, and the opaque `requestId`
under `notification-relay-publication`. The outcome is `processed` or the
returned error code. `slowConnectionsClosed` appears when the publication closed
connections over the pending limit. Other connections and disconnections are not logged. Successful responses include
aggregate offered and offline recipient counts. A repeated publication returns
and logs the original counts. A count describes the relay's routing decision.

Support staff with authorized operational log access can search by the request
reference and follow the [dispatch lookup procedure](../sendify-dashboard/convex/README.md#tracing-a-missed-notification).
Restrict the log sink to authorized operators and use its approved retention
period. Leave verbose Socket.IO and Engine.IO debug tracing disabled during
routine operation. Share only the opaque reference when escalating a request.

## Metrics and alerts

Every 60 seconds the relay logs one JSON line with the operation
`notification-relay-metrics`, and one more when it shuts down. The line covers
the time since the previous one (`windowMs`) and contains totals only. It never
includes project IDs, recipient IDs, or message text.

| Field | Meaning |
| --- | --- |
| `connections` | `active` now, and `opened` and `closed` in the window. `slowClosed` counts connections closed at the pending limit. `unavailable` counts authorization lookups that failed for new or open connections. |
| `publications.outcomes` | Authenticated publications by outcome: `processed` or the returned error code. |
| `publications.durationMs` | `p50`, `p95`, and `max` response time. |
| `recipients` | `intended` recipients of processed publications, and those `offered` the event on a connection to any relay. Repeated publications aren't counted again. |
| `eventLoopDelayMs` | `p99` and `max` delay before the process could run scheduled work. |
| `memoryMb` | Resident memory, heap in use, and the heap limit. |
| `alerts` | The alerts below that apply to the window. |

A gap between `intended` and `offered` is normal when recipients are offline.
A line with alerts is logged as a warning. In your log tool, notify the owner when
a line has a nonempty `alerts` list, and when no line arrives for three minutes.

| Alert | Raised when | Owner | Response |
| --- | --- | --- | --- |
| `publications_failing` | At least 5 publications, with 5% or more returning `RELAY_UNAVAILABLE` or `RELAY_OVERLOADED` | Repository owner | For `RELAY_UNAVAILABLE`, check the Convex deployment and `CONVEX_URL`, and [Redis](#when-redis-or-a-relay-fails) when there are several relays. For `RELAY_OVERLOADED`, compare traffic with the [publication budget](#publication-budget). The outbox retries, and history keeps every accepted notification. |
| `event_loop_slow` | The 99th percentile delay is over 250 ms | Repository owner | Compare `connections.active` and the publication count with earlier lines. If they are normal, restart the relay and check its CPU allowance. If they are high, reduce the load or move to a larger instance. |
| `connection_churn` | At least 20 connections closed, and they are half or more of those open during the window | Repository owner | Check for a deployment, proxy idle timeout, or network fault at that time. Clients reconnect and reload history without help. |
| `subscriptions_unavailable` | Any authorization lookup for a connection failed | Repository owner | Check the Convex deployment. Affected feeds show that live updates are offline until a lookup succeeds. |
| `slow_connections` | Any connection was closed at the pending limit | Repository owner | A few are normal on poor networks. If they continue, check `eventLoopDelayMs` and the host's outbound bandwidth. |
| `heap_pressure` | The heap in use is 85% or more of its limit | Repository owner | Plan a restart before the process runs out of memory. If it returns with a similar `connections.active`, look for a leak before adding memory. |

`tests/metrics.test.cjs` compares normal traffic with an authorization outage and a
blocked event loop, and checks that each alert has a row here.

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

## Bootstrap configuration

Set `NODE_ENV=production` for a deployed relay. The process validates the
following settings before listening.

| Setting | Production value |
| --- | --- |
| `CONVEX_URL` | The exact HTTPS origin of the Convex deployment used by the dashboard, with no path. Convex verifies the Clerk issuer and the `convex` audience and serves scoped recipient and publication authorization. |
| `SOCKET_PUBLISHER_TOKEN` | The server-only bearer token shared with that Convex deployment. Supply it without whitespace. |
| `FRONTEND_URL` | A comma-separated list of exact HTTP(S) browser origins, including any non-default ports. Wildcards are rejected. |
| `PORT` | The deployment port, from 1 to 65535. |
| `REDIS_URL` | Only for [more than one relay](#more-than-one-relay). A `redis://` or `rediss://` address that every relay for this Convex deployment shares. Leave it unset for one relay. |

For local development, copy `.env.example` to `.env`, choose a matching local
publisher token, and run `npm run dev`. With `NODE_ENV=development` or `test`,
the relay binds to loopback. The default local Convex origin is
`http://127.0.0.1:3210`, the browser origin is `http://localhost:3000`, and the
relay port is 5000. Port 0 selects a free port for isolated fixtures.

## Publication failures

`POST /send-notification` errors contain `code`, `error`, `retryable`, and
`requestId`. The opaque request reference matches the `X-Request-Id` response
header. Authenticated publishers can supply the UUIDv4 reference from a
dispatch. Invalid publications and malformed JSON return `INVALID_PUBLICATION`
with HTTP 400. Bodies over the admission limit return the same code with HTTP
413. Unexpected failures return HTTP 503 with retryable `RELAY_UNAVAILABLE`.

Use the request reference to correlate failures with relay telemetry. Error
envelopes and failure logs contain fixed diagnostics instead of payloads or
dependency errors.
