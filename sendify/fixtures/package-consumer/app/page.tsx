import { Sendify } from "sendify/server"
import { Sendify as ConditionalSendify } from "sendify"
import { Feed } from "../feed"

// This module executes on the server. The package root resolves through the
// react-server condition while the explicit server entry remains independent.
export default function Page() {
  const explicit = new Sendify("fixture-key", "fixture-project")
  const conditional = new ConditionalSendify("fixture-key", "fixture-project")
  if (typeof explicit.sendNotifications !== "function" || typeof conditional.sendNotifications !== "function") {
    throw new Error("The installed SDK did not load the sender on the server")
  }

  return <main><h1>SDK App Router consumer</h1><Feed /></main>
}
