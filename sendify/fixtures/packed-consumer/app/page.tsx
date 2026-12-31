import { Sendify } from "sendify/server"
import { FixtureFeed } from "../feed"

export default function Page() {
  const sender = new Sendify("fixture-key", "fixture-project")

  return (
    <main data-sender-ready={typeof sender.sendNotifications === "function"}>
      <FixtureFeed />
    </main>
  )
}
