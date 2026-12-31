import { createRoot } from "react-dom/client"
import { Feed } from "./feed"

const root = document.getElementById("root")
if (!root) throw new Error("Missing fixture root")
createRoot(root).render(<><h1>SDK React consumer</h1><Feed /></>)
