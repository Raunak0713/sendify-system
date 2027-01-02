import { getVisitor } from "@/lib/visitor";
import { projectId, sandboxOrigin } from "@/sandbox/config.mjs";
import { Inbox } from "./Inbox";
import { SampleSender } from "./SampleSender";

export default async function Page() {
  const visitor = await getVisitor();

  return (
    <main>
      <header>
        <h1>Notification demo</h1>
        {visitor && <Inbox projectId={projectId} userId={visitor} origin={sandboxOrigin()} />}
      </header>
      <SampleSender />
    </main>
  );
}
