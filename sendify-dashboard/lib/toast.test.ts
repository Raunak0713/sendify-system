import { describe, it, expect } from "vitest"
import { toastStyles } from "./toast"

describe("toastStyles", () => {
  it("sets success and error apart by color, with the same ink outline", () => {
    expect(toastStyles.success.style.background).not.toBe(toastStyles.error.style.background)
    expect(toastStyles.success.style.border).toBe(toastStyles.error.style.border)
  })
})
