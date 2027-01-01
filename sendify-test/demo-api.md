# Demo notification API

Each endpoint accepts a `POST` with `Content-Type: application/json` and an authenticated
session from the same isolated Clerk and Convex configuration as the demo. Use IDs
from that environment. The inbox obtains the recipient from the session and uses
the same Convex history and dismissal functions as the REST endpoints.

| Path | JSON request | Successful response (200) |
| --- | --- | --- |
| `/api/v1/send-notifications` | `{ projectId, userIds, content, buttonText?, buttonUrl?, idempotencyKey? }` | `{ success: true, notificationId }` |
| `/api/v1/get-notifications` | `{ projectId, cursor?, limit? }` | `{ success: true, notifications, nextCursor }` |
| `/api/v1/delete-notifications` | `{ projectId, notificationId }` | `{ success: true }` |

An authenticated owner sends to a project they own. The response identifies the
persisted notification. History items carry that same ID as `_id`, plus
`_creationTime`, `projectId`, `content` and the optional button fields. The
inbox updates through its Convex subscription. To dismiss, pass the accepted
ID as `notificationId`. Repeating a dismissal succeeds and affects only the
signed-in recipient's history.

## Retrying a send

Acceptance means the notification and its recipients were stored together. The
inbox reads the same records, so no later delivery step can fail after acceptance.
If a response is lost, repeat the same request with the same `idempotencyKey`. The
retry returns the original `notificationId` and uses no extra send limit. Using the
key with different content or recipients returns `IDEMPOTENCY_CONFLICT`. Keys accept
1–128 letters, digits, periods, underscores, colons, or hyphens and apply within one
project. A request without a key is a new send every time.

## Reading history

History is ordered newest first. A page holds 25 notifications unless `limit` asks
for 1–200. When `nextCursor` is a string, pass it as `cursor` to read the next page.
Notifications that arrive between requests don't shift later pages. `nextCursor` is
`null` on the last page. `_creationTime` is the stored time in Unix milliseconds.

## Errors

Every response includes `Cache-Control: no-store`. Errors use
`{ success: false, code, error }`, with a human-readable message in `error`.

| Status | Code |
| --- | --- |
| 400 | `INVALID_REQUEST` |
| 401 | `UNAUTHENTICATED` |
| 404 | `PROJECT_NOT_FOUND` (send) |
| 409 | `IDEMPOTENCY_CONFLICT` (send) |
| 415 | `EXPECTED_JSON` |
| 429 | `SEND_LIMIT` (send) |
| 500 | `UNAVAILABLE` |
