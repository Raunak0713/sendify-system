import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it, vi } from "vitest"
import type { Id } from "../convex/_generated/dataModel"
import { ProjectSendKey } from "./ProjectSendKey"

const { issueSendKey } = vi.hoisted(() => ({ issueSendKey: vi.fn() }))
vi.mock("convex/react", () => ({ useAction: () => issueSendKey }))

it("reveals a key only after confirmed issuance and clears it when dismissed", async () => {
  const apiKey = "synthetic-browser-fixture-key"
  issueSendKey.mockResolvedValue({ apiKey })
  const projectId = "synthetic-project" as Id<"projects">
  const user = userEvent.setup()

  render(<ProjectSendKey projectId={projectId} configured version={4} />)
  expect(screen.queryByText(apiKey)).not.toBeInTheDocument()
  expect(issueSendKey).not.toHaveBeenCalled()

  await user.click(screen.getByRole("button", { name: "Replace send key" }))
  expect(screen.getByRole("dialog")).toHaveTextContent("current key will stop working")
  expect(issueSendKey).not.toHaveBeenCalled()
  await user.click(screen.getByRole("button", { name: "Replace key" }))

  expect(await screen.findByText(apiKey)).toBeVisible()
  expect(issueSendKey).toHaveBeenCalledExactlyOnceWith({ projectId, expectedVersion: 4 })
  await user.click(screen.getByRole("button", { name: "Done" }))
  expect(screen.queryByText(apiKey)).not.toBeInTheDocument()
})
