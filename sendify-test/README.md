# Sendify example

One page with a send button and the SDK's notification feed. It needs no accounts or keys.

```bash
npm run setup
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). `npm run dev` also starts the sandbox, a stand-in for the Sendify API and relay that keeps everything in memory on this computer.

## What is example code and what is the product

| Part | Where it comes from |
| --- | --- |
| Notification feed and sender | The product: the `sendify` package, built from [`../sendify`](../sendify). The app has no feed of its own. |
| `lib/sendify.ts`, `app/actions.ts` | Example: a server action that sends only to the visitor who asked. |
| `app/api/session/route.ts`, `app/Inbox.tsx` | Example: a server route that issues a one-inbox session, and the feed that uses it. |
| `middleware.ts` | Example: gives each browser a made-up recipient. Your app would use its own signed-in account. |
| `sandbox/` | A stand-in for the Sendify API and relay that keeps everything in memory. It isn't a Sendify server. |

The real API and relay live in [`../sendify-dashboard`](../sendify-dashboard) and [`../sendify-socket`](../sendify-socket). `npm run test:demo` in `sendify-dashboard` runs the same exchange against them and against the sandbox, and fails if an answer differs. The one intended difference is that the sandbox issues a session to anyone with its made-up send key, and the real API only to the signed-in project owner. [Issue a session](../sendify-docs/quickstart.mdx) shows the real route.

The example is tested with Next.js 15.5.31, React 19, and the SDK, API, and relay from the same commit.

## How long data is kept

| Item | Value |
| --- | --- |
| Notification text and retry keys | In memory. Deleted an hour after the send, or when the sandbox stops. Dismissing a notification deletes its text immediately. |
| Inbox sessions | In memory. Deleted within a minute of expiring, one hour after they are issued. |
