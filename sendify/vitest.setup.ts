import { configure } from "@testing-library/react"
import { afterEach, beforeEach, expect, vi } from "vitest"

// A busy machine can take seconds to settle a render. Waits still end as soon as their condition holds.
configure({ asyncUtilTimeout: 5_000 })

// React reports unsettled updates and other races as console messages, so an unexpected one fails the test.
// A test that expects one replaces the spy with its own mock.
let unexpected: string[] = []

beforeEach(() => {
  unexpected = []
  for (const level of ["error", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      unexpected.push(args.map(String).join(" "))
    })
  }
})

afterEach(() => {
  expect(unexpected, "unexpected console output").toEqual([])
})
