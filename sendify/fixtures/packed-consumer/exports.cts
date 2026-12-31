import { Sendify } from "sendify/server"
import { NotificationFeed } from "sendify/client"

export const sender = new Sendify("fixture-key", "fixture-project")
export const feed = NotificationFeed
