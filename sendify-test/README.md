This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

Set up a Convex deployment and a Clerk instance dedicated to this demo, with synthetic accounts and data.
Use a separate pair for each environment that needs isolation, including hosted previews.

| Setting | Where to set it | What it controls |
| --- | --- | --- |
| `NEXT_PUBLIC_CONVEX_URL` | Demo Next.js app, before building | The Convex deployment used by both the same-origin REST handlers and the browser inbox subscription. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` | Demo Next.js app | Sign-in and the authenticated server session. Both keys must belong to the same fixture Clerk instance. |
| `CLERK_JWT_ISSUER_DOMAIN` | Demo Convex deployment | The fixture Clerk issuer. Use the frontend API URL from the Clerk `convex` JWT template. |
| `DEMO_FEED_PROJECT_ID` | Demo Next.js app | The fixture project shown by the inbox at `/`. |
| `DEMO_FEED_SAMPLE_RECIPIENT_ID` | Demo Next.js app | The Clerk user ID of the synthetic project owner. Enables the sample button for this account at `/`. |

The demo REST API is served by the Next.js app. Convex stores notifications and delivers updates to
the browser over its own WebSocket connection at the configured Convex origin. Clerk supplies the
session for both paths.
Set the Convex URL to the deployment origin, such as `https://your-demo.convex.cloud`. A missing
or invalid origin prevents both paths from contacting a backend.

Sign in as a fixture owner, complete onboarding, and create a project from the dashboard. Use the
returned project ID for `DEMO_FEED_PROJECT_ID`. Set `DEMO_FEED_SAMPLE_RECIPIENT_ID` to that
same synthetic owner's Clerk user ID. Restart the app after changing either setting.

While signed in as that owner, open `/` and click **Send a sample to my inbox**. The server uses
the configured project and the owner's authenticated session to send the fixed sample to the
owner's own inbox. Open the bell to see the notification and reload to see it in history.
The sample uses the same owner authorization and daily limit as the demo send API. Leave the
sample recipient setting unset to disable the button.

To send a fixture notification to a different synthetic account, use that account's Clerk user ID
in `userIds` and sign in as that recipient to view it. See the [demo API contract](demo-api.md).

Run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
