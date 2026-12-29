import { describe, it, expect } from "vitest"
import { toastStyles } from "./toast"

describe("toastStyles", () => {
  it("has a success style with gradient background", () => {
    expect(toastStyles.success.style.background).toContain("linear-gradient")
    expect(toastStyles.success.style.color).toBe("black")
  })

  it("has an error style with dark background", () => {
    expect(toastStyles.error.style.backgroundColor).toBe("#1A1A1D")
    expect(toastStyles.error.style.color).toBe("#D0D0D0")
  })
})
