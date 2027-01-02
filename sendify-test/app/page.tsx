import { getVisitor } from "@/lib/visitor";
import { projectId, sandboxOrigin } from "@/sandbox/config.mjs";
import { Inbox } from "./Inbox";
import { SampleSender } from "./SampleSender";

export default async function Page() {
  const visitor = await getVisitor();

  return (
    <>
      <a className="skip-link" href="#content">Skip to main content</a>
      <header>
        <h1>Sendify example</h1>
        {visitor && <Inbox projectId={projectId} userId={visitor} origin={sandboxOrigin()} />}
      </header>
      <main id="content" tabIndex={-1}>
        <p>
          Send yourself a sample notification, then open the bell to read it. Everything stays in a
          sandbox on this computer, and nothing is sent to a real person.
        </p>
        <SampleSender />
      </main>
    </>
  );
}
