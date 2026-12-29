import { describe, it, expect } from "vitest"
import { render, screen } from "@testing-library/react"
import { Folder } from "lucide-react"
import { StatCard } from "./StatCard"

describe("StatCard", () => {
  const defaultProps = {
    label: "Total Projects",
    value: 3,
    max: 5,
    icon: Folder,
    gradient: "from-[#FF4D00] to-[#FFC700]",
  }

  it("renders the label and value", () => {
    render(<StatCard {...defaultProps} />)
    expect(screen.getByText("Total Projects")).toBeInTheDocument()
    expect(screen.getByText("3")).toBeInTheDocument()
  })

  it("shows percentage for Usage Rate label", () => {
    render(<StatCard {...defaultProps} label="Usage Rate" value={50} max={100} />)
    expect(screen.getByText("50%")).toBeInTheDocument()
  })

  it("caps percentage at 100%", () => {
    render(<StatCard {...defaultProps} label="Usage Rate" value={200} max={100} />)
    expect(screen.getByText("100%")).toBeInTheDocument()
  })
})
