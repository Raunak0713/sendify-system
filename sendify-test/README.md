# Sendify example

One page with a send button and the SDK's notification feed. Use it to see how the pieces fit together before you follow the [integration guides](../sendify-docs). It needs no accounts or keys.

## Run it

You need the Node.js version in `.node-version` (22.12 or later, 24, and 26 also work) and npm 10 or 11. From this folder:

```bash
npm run setup
npm run dev
```

1. Open [http://localhost:3000](http://localhost:3000).
2. Select **Send notification**. The page shows **Sent. Open the bell to read it.**
3. Open the bell. It shows **Live updates on** and your message.
4. Press Ctrl+C in the terminal to stop the app and its sandbox.

`setup` installs the locked packages and this repository's SDK. It doesn't change a lockfile. Run it again after you change the SDK. A plain `npm ci` installs the SDK from npm, which has the same version number but lacks the entry points this example imports.

To use other ports, set `PORT` for the app and `SENDIFY_SANDBOX_URL` for the sandbox, such as `PORT=3100 SENDIFY_SANDBOX_URL=http://127.0.0.1:4110 npm run dev`.

## Start again with an empty inbox

Everything the example stores is in memory or in one browser cookie, so a reset can't touch real data.

| To reset | Do this | You should see |
| --- | --- | --- |
| Every inbox and send | Press Ctrl+C, then run `npm run dev` again and reload the page | The bell shows no count, and the feed shows **No notifications yet**. |
| Only your visitor | Open the page in a new private window, or delete the `example-visitor` cookie | A new made-up recipient with an empty inbox. Other windows keep theirs. |
| The installed packages and build | Stop the example, delete `node_modules` and `.next` in this folder, and run `npm run setup` | `Ready. Start the example with npm run dev.` |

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

## Keep it on your computer

This example isn't meant to be hosted. The sandbox listens only on this computer, and `SENDIFY_SANDBOX_URL` accepts only an address on this computer. There is no production or preview environment, so there is nothing to roll back.

| Item | Value |
| --- | --- |
| Owner | The repository owner, who approves changes here. |
| Services it depends on | The sandbox that `npm run dev` starts. Installing packages also uses the npm registry. |
| Accounts, keys, and hosted data | None. The project ID and send key in `sandbox/config.mjs` are made up. |
| Visitor cookie | `example-visitor`, until the browser closes. |
| Notification text and retry keys | In memory. Deleted an hour after the send, or when the sandbox stops. Dismissing a notification deletes its text immediately. |
| Inbox sessions | In memory. Deleted within a minute of expiring, one hour after they are issued. |

To retire a copy, stop `npm run dev` and delete the folder. Another copy on other ports isn't affected.

If you want a hosted demo, build it from the guides with its own project and accounts, and name its owner first.

## Check a change

```bash
npm run verify
```

It needs no `.env` file, key, or account. CI runs the same commands from a clean checkout, in `.github/workflows/demo-sdk-consumer.yml`. Each step starts its own sandbox with made-up visitors and removes it afterwards, so you can run the steps again in any order. Set `SDK_CHROMIUM_EXECUTABLE_PATH` to use a browser other than the installed Chrome.

| Step in `verify` | What it checks | What it prints when it passes |
| --- | --- | --- |
| `npm run lint`, `npm run typecheck` | The code, without running it | No errors |
| `npm run test:sandbox` | The sandbox's answers, limits, and expiry | `fail 0` |
| `node tests/build-offline.mjs` | A production build with other computers blocked | The list of routes |
| `npm run test:browser` | The built app in Chrome | `fail 0` |

To repeat the steps under [Run it](#run-it) automatically, stop the example and run `node tests/readme.mjs`. It ends with `The README's steps sent and showed a notification, then stopped cleanly.`

If a step fails, run `npm run setup` first. These messages mean that the setup is at fault, and not the change you are checking:

| Message | What to do |
| --- | --- |
| `This example needs the SDK built from this repository.` | The SDK from npm is installed. Run `npm run setup`. |
| `is in use. Stop the other program` | Another copy is running. Stop it, or [use other ports](#run-it). |
| An `EBADENGINE` warning while packages install | Use the Node.js version in `.node-version`. |
| `Chromium distribution 'chrome' is not found` | Install Chrome, or set `SDK_CHROMIUM_EXECUTABLE_PATH`. |

Automated checks can't judge how a screen reader sounds. After a visible change, also send and dismiss a notification with VoiceOver or NVDA, and repeat it at 200% browser zoom.
