import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useQuery } from "convex/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import BillingPage from "../app/(main)/dashboard/billing/page"

vi.mock("convex/react", () => ({ useQuery: vi.fn() }))

type RazorpayConstructor = NonNullable<typeof window.Razorpay>
type RazorpayOptions = ConstructorParameters<RazorpayConstructor>[0]

const orderId = "order_checkout_fixture"
const orderRequest = vi.fn<(init: RequestInit) => Promise<Response>>()
let providerOptions: RazorpayOptions

beforeEach(() => {
  vi.mocked(useQuery).mockReturnValue(null)
  vi.stubGlobal("Razorpay", class {
    constructor(options: RazorpayOptions) {
      providerOptions = options
    }
    on() {}
    open() {}
  })
  orderRequest.mockImplementation(async (init) => {
    const { quote } = JSON.parse(String(init.body))
    return Response.json({
      success: true,
      orderId,
      keyId: "rzp_test_fixture",
      amount: quote.amountPaise ?? 9900,
      currency: "INR",
      notifications: 1000,
    })
  })
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url === "/api/v1/create-order") return orderRequest(init)
    throw new Error(`Unexpected fixture request to ${url}`)
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

it("uses only the currently valid custom amount and hides the stale quote", async () => {
  const user = userEvent.setup()
  render(<BillingPage />)
  const input = screen.getByRole("textbox", { name: "Custom amount in rupees" })
  expect(input).toHaveValue("500")
  expect(screen.getByRole("button", { name: /Buy ₹500 worth/ })).toBeEnabled()
  expect(screen.getByText("7,018")).toBeInTheDocument()

  for (const invalid of ["", "499.5", "99", "100001", "invalid"]) {
    await user.clear(input)
    if (invalid) await user.type(input, invalid)
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input).toHaveAccessibleDescription("Enter a whole amount from ₹100 to ₹1,00,000.")
    const buy = screen.getByRole("button", { name: "Buy custom notifications" })
    expect(buy).toBeDisabled()
    expect(screen.queryByText("7,018")).not.toBeInTheDocument()
    await user.click(buy)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  }
  expect(orderRequest).not.toHaveBeenCalled()

  await user.clear(input)
  await user.type(input, "750")
  await user.click(screen.getByRole("button", { name: /Buy ₹750 worth/ }))
  const dialog = screen.getByRole("dialog", { name: "Confirm Purchase" })
  expect(within(dialog).getByText("₹750")).toBeInTheDocument()
  expect(within(dialog).getByText("11,518")).toBeInTheDocument()
  await user.click(within(dialog).getByRole("button", { name: "Pay Now" }))

  expect(orderRequest).toHaveBeenCalledOnce()
  expect(JSON.parse(String(orderRequest.mock.calls[0]?.[0].body))).toMatchObject({
    quote: { amountPaise: 75000 },
  })
  expect(providerOptions).toMatchObject({ order_id: orderId, amount: 75000, currency: "INR" })
})
