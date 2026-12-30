import { auth } from "@clerk/nextjs/server";
import { DemoSampleButton } from "./DemoSampleButton";
import { NotificationFeed } from "./NotificationFeed";

export const dynamic = "force-dynamic";

export default async function Page() {
  const projectId = process.env.DEMO_FEED_PROJECT_ID;

  const sampleRecipientId = process.env.DEMO_FEED_SAMPLE_RECIPIENT_ID;
  const canSendSample = projectId && sampleRecipientId && (await auth()).userId === sampleRecipientId;

  return (
    <main className="min-h-screen space-y-4 p-6 text-white">
      {canSendSample && <DemoSampleButton />}
      {projectId ? <NotificationFeed projectId={projectId} /> : <p>The demo inbox is not configured.</p>}
    </main>
  );
}
