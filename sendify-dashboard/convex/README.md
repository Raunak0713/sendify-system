# Welcome to your Convex functions directory!

Write your Convex functions here.
See https://docs.convex.dev/functions for more.

A query function that takes two arguments looks like:

```ts
// functions.js
import { query } from "./_generated/server";
import { v } from "convex/values";

export const myQueryFunction = query({
  // Validators for arguments.
  args: {
    first: v.number(),
    second: v.string(),
  },

  // Function implementation.
  handler: async (ctx, args) => {
    // Read the database as many times as you need here.
    // See https://docs.convex.dev/database/reading-data.
    const documents = await ctx.db.query("tablename").collect();

    // Arguments passed from the client are properties of the args object.
    console.log(args.first, args.second);

    // Write arbitrary JavaScript here: filter, aggregate, build derived data,
    // remove non-public properties, or create new objects.
    return documents;
  },
});
```

Using this query function in a React component looks like:

```ts
const data = useQuery(api.functions.myQueryFunction, {
  first: 10,
  second: "hello",
});
```

A mutation function looks like:

```ts
// functions.js
import { mutation } from "./_generated/server";
import { v } from "convex/values";

export const myMutationFunction = mutation({
  // Validators for arguments.
  args: {
    first: v.string(),
    second: v.string(),
  },

  // Function implementation.
  handler: async (ctx, args) => {
    // Insert or modify documents in the database here.
    // Mutations can also read from the database like queries.
    // See https://docs.convex.dev/database/writing-data.
    const message = { body: args.first, author: args.second };
    const id = await ctx.db.insert("messages", message);

    // Optionally, return a value from your mutation.
    return await ctx.db.get(id);
  },
});
```

Using this mutation function in a React component looks like:

```ts
const mutation = useMutation(api.functions.myMutationFunction);
function handleButtonPress() {
  // fire and forget, the most common way to use mutations
  mutation({ first: "Hello!", second: "me" });
  // OR
  // use the result once the mutation has completed
  mutation({ first: "Hello!", second: "me" }).then((result) =>
    console.log(result),
  );
}
```

Use the Convex CLI to push your functions to a deployment. See everything
the Convex CLI can do by running `npx convex -h` in your project root
directory. To learn more, launch the docs with `npx convex docs`.

## Notification retention

The notification retention job runs every minute and commits bounded batches.

- Project memberships expire after 30 days without an accepted notification. Removing a member revokes its history immediately and schedules bounded removal of its inbox links.
- Notification payloads expire 90 days after acceptance. Payloads remain available in project history during that period even if every inbox link is dismissed or removed. Expiry does not refund quota.
- Inbox links end when their membership or payload expires. The job saves its orphan scan cursor so it can resume reconciliation of links with missing references.
- Outbox and dismissal audit records follow the project lifecycle. Outbox records retain the idempotency receipt after payload expiry. Terminal delivery processing removes the queued recipient IDs. Recipient session tokens expire independently after one hour.

The [Stored data and retention](../../sendify-docs/data.mdx) guide publishes these
periods. The repository owner is accountable for each claim. Change the guide, the
code, and the check together.

| Published claim | Implementation | Check |
| --- | --- | --- |
| Notification text is kept for 90 days | `retention.ts` `sweep` | `tests/docs-retention.test.ts`, `tests/notification-retention.integration.test.ts` |
| Recipient IDs are kept for 30 days after the last notification | `retention.ts` `sweep` | `tests/docs-retention.test.ts`, `tests/notification-retention.integration.test.ts` |
| Queued recipient IDs are removed when live delivery ends | `outbox.ts` `releaseDelivery` | `tests/docs-retention.test.ts` |
| Sessions are stored as a hash and removed after 1 hour | `recipientSession.ts` | `tests/docs-retention.test.ts` |
| Dismissal removes one inbox entry and keeps the text | `notification.ts` `deleteNotificationForMember` | `tests/docs-retention.test.ts`, `tests/recipient-dismissal.test.ts` |
| Removing a recipient deletes the ID and inbox entries | `member.ts` `deleteMember` | `tests/docs-retention.test.ts`, `tests/notification-retention.integration.test.ts` |
| Deleting a project deletes its data and keeps usage counts | `projectDeletion.ts` | `tests/docs-retention.test.ts` |
| Logs leave out text, recipient IDs, sessions, and keys | `lib/api-logger.ts`, the relay's publication log | `tests/api-error-redaction.test.ts`, the relay's `server-smoke.test.cjs` and `metrics.test.cjs` |

Log and backup periods belong to the hosting accounts. The repository owner records
them for the hosted service before the guide states a number.

The first retention passes initialize activity for legacy memberships from the latest indexed inbox link or membership creation time. Cleanup processes records strictly older than each cutoff. The `notification_retention` and `removed_member_retention` function logs report aggregate counts per batch.

## API rate budgets

Each dashboard route applies a coarse process-local ingress cap before decoding its body or contacting Convex. The application ignores `Forwarded`, `X-Forwarded-For`, and other client-supplied addresses. An ingress proxy can provide deployment-wide traffic filtering using the connection address or forwarding headers that it replaces itself.

All dashboard replicas must use the same Convex deployment. Authenticated requests share an atomic one-minute budget across replicas. Recipient operations use the verified recipient and project, so multiple sessions for the same recipient share the budget. Reads and dismissals have separate limits at 60 and 30 requests per minute. Session issuance is limited to 60 per owner and project. Order creation and verification each allow 10 per signed-in actor. Sends use 20 per principal and project and retain the owner-wide send ceiling. Replaying an accepted idempotency key does not spend another send allowance.

Rate denials return HTTP 429 with an integer `Retry-After` in seconds. If Convex cannot check the budget, the route returns its dependency error before provider or notification work. Expired budget rows are deleted in bounded scheduled batches.


## Notification delivery diagnostics

The dashboard returns an opaque `X-Request-Id` on send and recipient history attempts.
Successful sends also return `X-Acceptance-Request-Id` when available. The acceptance
reference is stored with the outbox entry, survives retries, and accompanies authenticated
relay calls. If an idempotent replay finds a previously accepted send, its new API
request reference still points back to the original acceptance reference.

Search the dashboard, Convex action, and relay logs for that acceptance reference
to follow queue claims, relay offers, and retries. History recovery emits its own
request reference. A successful relay response confirms an offer to online subscribers.
The recipient history endpoint can recover stored notifications after an outage.

The relay's `POST /send-notification` returns a UUID in `X-Request-Id`. Error
responses include the same `requestId`, a stable `code`, a short `error`
message, and a `retryable` boolean. An authenticated publisher can supply a
valid UUIDv4 to correlate the relay attempt with durable acceptance.

| HTTP | Code | Recovery |
| --- | --- | --- |
| 400 / 413 | `INVALID_PUBLICATION` | Have the integration administrator correct the request body or size. |
| 401 | `PUBLISHER_UNAUTHORIZED` | Have the integration administrator check the relay credentials. |
| 403 | `PUBLICATION_FORBIDDEN` | Contact support to review authorization for the current outbox claim. |
| 503 | `RELAY_UNAVAILABLE` | Allow the outbox to retry automatically. Check durable history and contact support if live updates remain unavailable. |
| 200 | Routing summary | Check the offered and offline counts. The original send remains accepted and available in recipient history. |

Project notification history displays the recovery guidance after a terminal
live routing failure. Automatic retries reuse the accepted notification and
its original quota charge.

For latency dashboards, ingest the structured `metric` records. Their names are
`notification_accept_latency`, `notification_queue_lag`, `notification_dispatch_latency`,
and `notification_history_recovery`. Each records milliseconds and a bounded
outcome dimension. Keep request references in logs, outside metric dimensions.

## Notification quota reconciliation

An accepted recipient costs one notification. The owner projection combines
the free entitlement (100 notifications per credit) and the net purchased
entitlement. The billing ledger records capture and refund adjustments in
notification units. Charged usage draws down free capacity first.

Each accepted send writes an owner debit and updates the owner's charged total
in the same transaction as notification acceptance. A debit records the charged
total before the send and the number of notifications accepted. Add the first
debit's preceding total to subsequent debit quantities to reconcile an owner
with usage predating the debit ledger. Retries of the same accepted intent and
rejected sends produce no debit. The ledger stores only owner-level counts and
survives notification expiry and project deletion. The legacy credit field
represents the remaining free credit blocks.

### Tracing a missed notification

In the project's notification history, open **Details** and select **Copy support
reference**. The send endpoint returns the same reference in
`X-Acceptance-Request-Id`, including on an idempotent retry. History rows created
before acceptance references were recorded still show their notification IDs.

With authorized access to the correct Convex deployment, run the internal
`outbox:lookupDispatchReference` query with `{ "reference": "<support-reference>" }`.
The result reports the persisted acceptance time, worker attempt count, and
current routing outcome. Search structured logs for that UUID in `requestId`
to join the acceptance, worker claims and dispatches, and relay HTTP outcomes.
A processed relay attempt records routing offers and offline counts. The
recipient's device may still need to recover the notification through history.
Share the UUID with support and keep the message, recipient IDs, and credentials
in the project.
