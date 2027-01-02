# Relay recovery

The repository owner owns this runbook and the relay, decides when to roll back,
and keeps access to the relay's host and the Convex deployment.

## What a relay failure can and can't lose

The relay keeps its connections, recent publication IDs, and traffic budgets in
memory. It stores nothing else, so any relay host can be replaced by a new one
with the same settings.

| Data | Where it lives | After a relay is lost |
| --- | --- | --- |
| Accepted notifications, recipients, and quota | Convex, written before the relay is called | Unchanged |
| Live deliveries that haven't finished | The Convex outbox | Retried up to 5 times over about 15 to 30 seconds, or longer when attempts time out, then marked unavailable. The notification stays in history. |
| Open connections | Relay memory | Closed. Feeds reconnect with increasing delays and reload recent history. |
| Recent publication IDs | Relay memory | Forgotten. A retried publication can be offered twice, and the feed shows it once. |

Don't clear the outbox or resend notifications to recover from an outage. A new
send creates a second notification and uses quota.

## Identify the problem

1. Request `GET /livez` and `GET /readyz` on the relay. `/livez` names the running revision.
2. Find the latest `notification-relay-metrics` line and its
   [alerts](README.md#metrics-and-alerts).
3. Check the time of the last relay, Convex, and dashboard deployment.

| What you see | Go to |
| --- | --- |
| No response, or no metrics line for three minutes | [Relay outage](#relay-outage) |
| `/readyz` returns `200`, with `publications_failing` or `subscriptions_unavailable` | [Convex or configuration failure](#convex-or-configuration-failure) |
| Problems that began with a relay deployment | [Bad release](#bad-release) |
| Some recipients get live updates and others don't | [More than one relay process](#more-than-one-relay-process) |

## Relay outage

1. Start a replacement from the last good revision with the same `CONVEX_URL`,
   `SOCKET_PUBLISHER_TOKEN`, and `FRONTEND_URL`. Keep the public address. If it has
   to change, update `SOCKET_SERVER_URL` on Convex and `NEXT_PUBLIC_SOCKET_SERVER_URL`
   on the dashboard, then rebuild the dashboard. Apps that pass `socketUrl` need the
   new address too.
2. Wait for `GET /readyz` to return `200`, then send it traffic.
3. [Confirm recovery](#confirm-recovery).

Sends are still accepted during the outage, and recipients see them when a feed
loads or reconnects.

## Convex or configuration failure

The relay checks each connection and publication with Convex. Restarting it
doesn't help while Convex is unavailable.

1. Check the Convex deployment's status and recent deployments.
2. Confirm that the relay's `CONVEX_URL` names that deployment, and that
   `SOCKET_PUBLISHER_TOKEN` is the same on both. A `401` for every publication
   means the tokens differ.
3. After Convex recovers, [confirm recovery](#confirm-recovery). If Convex itself
   lost data, restore it first. The relay has no copy.

## Bad release

1. Deploy the previous release: the revision you wrote down
   [before deploying](README.md#deploy-a-release), or the newest earlier one that
   passed the **Relay release** and **Dashboard send contract** workflows. Start its
   archive, or use the host's rollback. On Render, **Rollback** reuses the earlier
   build and turns automatic deploys off. The relay has no stored state to migrate
   back. Confirm the result with the `revision` in `GET /livez`.
2. If the release changed the [publication format](README.md#publication-format),
   roll back the Convex functions first, so the older relay never receives a version
   it rejects.
3. [Confirm recovery](#confirm-recovery), then fix the problem on a branch.

## More than one relay process

Several relays must share one Redis server. Without it, a publication reaches only
the recipients connected to the relay that received it.

1. Confirm that `REDIS_URL` is set to the same server on every relay, and that they
   all use the same `CONVEX_URL`.
2. Look for the latest `notification-relay-peers` line on each relay. `disconnected`
   without a later `connected` means that the relay can't reach Redis. Check the server
   and the network between them. See [what each failure does](README.md#when-redis-or-a-relay-fails).
3. If you can't restore Redis soon, scale back to one relay and remove its `REDIS_URL`.

Affected recipients see what they missed after a reconnect or reload.

## Confirm recovery

1. `GET /readyz` returns `200`.
2. Send a notification to a synthetic recipient with an open feed. It appears
   without a reload.
3. The next metrics line has no alerts, and `connections.active` is returning to
   its usual level.
4. In project history, notifications accepted during the outage are present.
   **Live update unavailable** on one means that its retries ended. It needs no action.
5. Record the start time, the recovery time, the cause, and the revisions involved.

## Drill

The drill runs the relay as its own process against an isolated backend. It kills
the relay without warning, accepts a send during the outage, and starts a new
relay at the same address. It then checks that stored notifications didn't change,
that the open feed shows the missed notification once, and that live updates work.
It also runs with the dashboard tests in CI.

```sh
npm --prefix sendify-dashboard test -- tests/relay-replacement.integration.test.tsx
```

| Date | Environment | New relay listening to feed recovered | Old relay killed to feed recovered | Evidence |
| --- | --- | ---: | ---: | --- |
| 2027-01-02 | Isolated, one feed, macOS with Node.js 26 (four runs, one alongside other tests) | 0.5 to 2.3 s | 0.8 to 3.1 s | Drill output |

These times exclude noticing the outage and starting a host, which take most of
a real recovery. Repeat the drill after changing reconnection, the outbox, or
shutdown, and add a row. Add one for the deployed relay before promising an
uptime or recovery time.
