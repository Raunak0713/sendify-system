import { NotificationFeed } from "./NotificationFeed";

export const dynamic = "force-dynamic";

export default function Page() {
  const projectId = process.env.DEMO_FEED_PROJECT_ID;

  return (
    <main className="min-h-screen p-6 text-white">
      {projectId ? <NotificationFeed projectId={projectId} /> : <p>The demo inbox is not configured.</p>}
    </main>
  );
}
