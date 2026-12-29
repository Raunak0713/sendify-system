import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { Folder } from "lucide-react"
import { EmptyState } from "./EmptyState"

describe("EmptyState", () => {
  it("renders title and description", () => {
    render(<EmptyState icon={Folder} title="No items" description="Create your first item" />)
    expect(screen.getByText("No items")).toBeInTheDocument()
    expect(screen.getByText("Create your first item")).toBeInTheDocument()
  })

  it("renders action when provided", () => {
    render(
      <EmptyState
        icon={Folder}
        title="No items"
        description="Create your first item"
        action={<button>Create</button>}
      />,
    )
    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument()
  })

  it("does not render action when not provided", () => {
    const { container } = render(<EmptyState icon={Folder} title="No items" description="Create your first item" />)
    expect(container.querySelector("button")).not.toBeInTheDocument()
  })
})
