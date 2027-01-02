import { render, screen } from "@testing-library/react"
import { useQuery } from "convex/react"
import { getFunctionName } from "convex/server"
import { expect, it, vi } from "vitest"
import ProjectsPage from "../app/(main)/dashboard/projects/page"

vi.mock("convex/react", () => ({ useMutation: vi.fn(), useQuery: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

it("shows every project card without waiting for an animation, in any order", () => {
  const longName = "プロジェクト通知システム".repeat(5)
  let projects = [{ _id: "fixture-first", name: longName }, { _id: "fixture-second", name: "Second project" }]
  vi.mocked(useQuery).mockImplementation((reference, _args = {}) =>
    {
    switch (getFunctionName(reference)) {
      case "project:getAllProjects": return projects
      case "project:getProjectStats": return {
        accepted: 1200, acceptedIsPartial: true, recipients: 2, recipientsIsPartial: false, lastSentAt: undefined,
      }
      default: return []
    }
  })

  function expectCards() {
    const cards = screen.getAllByRole("link")
    expect(cards.map((card) => card.getAttribute("href"))).toEqual(
      projects.map(({ _id }) => `/dashboard/projects/${_id}`),
    )
    cards.forEach((card, index) => {
      expect(card).toBeVisible()
      expect(card).toHaveAccessibleName(expect.stringContaining(projects[index]!.name))
      // A capped count says so.
      expect(card).toHaveTextContent(/Accepted1,200\+Recipients2Nothing sent yet/)
      // Inline styles outrank the stylesheet, so a hidden starting state here would survive reduced motion.
      expect(card).not.toHaveAttribute("style")
      for (const icon of card.querySelectorAll("svg")) expect(icon).not.toHaveClass("opacity-0")
    })
  }

  const { rerender } = render(<ProjectsPage />)
  expectCards()
  projects = [...projects].reverse()
  rerender(<ProjectsPage />)
  expectCards()
})
