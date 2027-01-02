import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { StatCard } from "./StatCard"

describe("StatCard", () => {
  it("shows the label, a grouped figure, and its detail", () => {
    render(<StatCard label="Used" value={1628} detail="of 5,000" tone="sky" />)
    expect(screen.getByText("Used")).toBeVisible()
    expect(screen.getByText("1,628")).toBeVisible()
    expect(screen.getByText("of 5,000")).toBeVisible()
  })

  it("says that a figure is loading instead of showing zero", () => {
    render(<StatCard label="Accepted" value={undefined} tone="mint" />)
    expect(screen.getByText("Loading")).toBeInTheDocument()
    expect(screen.queryByText("0")).not.toBeInTheDocument()
  })

  it("links the card by its label", () => {
    render(<StatCard label="Recipients" value="500+" tone="sky" href="/dashboard/projects/fixture/recipients" />)
    expect(screen.getByRole("link", { name: "Recipients" })).toHaveAttribute("href", "/dashboard/projects/fixture/recipients")
  })
})
