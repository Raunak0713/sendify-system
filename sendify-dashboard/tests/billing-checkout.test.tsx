import { act, cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useQuery } from "convex/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import BillingPage from "../app/(main)/dashboard/billing/page"

vi.mock("convex/react", () => ({ useQuery: vi.fn() }))

type RazorpayConstructor = NonNullable<typeof window.Razorpay>
type RazorpayOptions = ConstructorParameters<RazorpayConstructor>[0]

const orderId = "order_checkout_fixture"
const providerCallback = {
  razorpay_order_id: orderId,
  razorpay_payment_id: "pay_checkout_fixture",
  razorpay_signature: "fixture-signature",
}

const orderRequest = vi.fn<(init: RequestInit) => Promise<Response>>()
const verifyRequest = vi.fn<(init: RequestInit) => Promise<Response>>()
const providerOpen = vi.fn()
let providerOptions: RazorpayOptions
let failPayment: () => void

beforeEach(() => {
  vi.mocked(useQuery).mockReturnValue(null)
  vi.stubGlobal("Razorpay", class {
    constructor(options: RazorpayOptions) {
      providerOptions = options
    }
    on(_event: "payment.failed", listener: () => void) {
      failPayment = listener
    }
    open() {
      providerOpen()
    }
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
    if (url === "/api/v1/verify-payment") return verifyRequest(init)
    throw new Error(`Unexpected fixture request to ${url}`)
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

async function openCheckout() {
  const user = userEvent.setup()
  render(<BillingPage />)
  await user.click(screen.getByRole("button", { name: /Buy ₹500 worth/ }))
  await user.click(screen.getByRole("button", { name: "Pay Now" }))
  expect(screen.getByRole("status")).toHaveTextContent("Checkout is open in Razorpay.")
  expect(providerOpen).toHaveBeenCalledOnce()
  return user
}

function expectUnconfirmedPayment() {
  expect(screen.getByRole("status")).toHaveTextContent("Payment status could not be confirmed.")
  expect(screen.getByRole("status")).toHaveTextContent(orderId)
  expect(screen.getByRole("button", { name: "Check payment status" })).toBeEnabled()
  expect(screen.getByRole("button", { name: /Buy ₹500 worth/ })).toBeDisabled()
  expect(orderRequest).toHaveBeenCalledOnce()
}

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

it.each([
  ["failed fetch", () => Promise.reject(new TypeError("Unavailable"))],
  ["invalid JSON", () => Promise.resolve(new Response("<html>Unavailable</html>", { status: 502 }))],
  ["verification error", () => Promise.resolve(Response.json({ success: false, error: "Unavailable" }, { status: 503 }))],
])("lets the customer recheck after %s without creating another order", async (_label, response) => {
  verifyRequest.mockImplementationOnce(response)
  verifyRequest.mockResolvedValueOnce(Response.json({ success: true, status: "credited", notificationsAdded: 1000 }))
  const user = await openCheckout()

  await act(() => providerOptions.handler(providerCallback))
  expectUnconfirmedPayment()
  await user.click(screen.getByRole("button", { name: "Check payment status" }))

  expect(screen.getByRole("status")).toHaveTextContent("1,000 notifications added.")
  expect(screen.getByRole("status")).toHaveTextContent(orderId)
  expect(screen.getByRole("button", { name: /Buy ₹500 worth/ })).toBeEnabled()
  expect(verifyRequest).toHaveBeenCalledTimes(2)
  for (const [request] of verifyRequest.mock.calls) {
    expect(JSON.parse(String(request.body))).toEqual(providerCallback)
  }
  expect(orderRequest).toHaveBeenCalledOnce()
})

it("leaves verification with a retry action when its network deadline expires", async () => {
  await openCheckout()
  const controller = new AbortController()
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal)
  verifyRequest.mockImplementationOnce((request) => new Promise((_resolve, reject) => {
    expect(request.signal).toBe(controller.signal)
    controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true })
  }))

  let verification: Promise<void> | undefined
  act(() => { verification = providerOptions.handler(providerCallback) })
  expect(screen.getByRole("status")).toHaveTextContent("Verifying payment")
  expect(timeout).toHaveBeenCalledWith(15000)
  act(() => providerOptions.modal.ondismiss())
  expect(screen.getByRole("status")).toHaveTextContent("Verifying payment")
  await act(async () => {
    controller.abort(new DOMException("Deadline exceeded", "TimeoutError"))
    await verification
  })
  expectUnconfirmedPayment()
})

it("keeps capture pending and rechecks the same payment after a delayed return", async () => {
  verifyRequest.mockResolvedValueOnce(Response.json({ success: false, status: "pending" }, { status: 202 }))
  verifyRequest.mockResolvedValueOnce(Response.json({ success: true, status: "already_processed" }))
  const user = await openCheckout()

  await act(() => providerOptions.handler(providerCallback))
  expect(screen.getByRole("status")).toHaveTextContent("Payment is awaiting capture.")
  expect(screen.getByRole("status")).toHaveTextContent(orderId)
  expect(screen.getByRole("button", { name: /Buy ₹500 worth/ })).toBeDisabled()
  await user.click(screen.getByRole("button", { name: "Check payment status" }))
  expect(screen.getByRole("status")).toHaveTextContent("Payment already processed.")
  expect(screen.getByRole("button", { name: /Buy ₹500 worth/ })).toBeEnabled()
  expect(orderRequest).toHaveBeenCalledOnce()
})

it.each(["cancelled", "failed"])("restores checkout controls when the provider closes after a %s payment", async (outcome) => {
  const user = await openCheckout()
  if (outcome === "failed") act(() => failPayment())
  expect(screen.getByRole("button", { name: /Buy ₹500 worth/ })).toBeDisabled()
  act(() => providerOptions.modal.ondismiss())

  expect(screen.getByRole("status")).toHaveTextContent(outcome === "failed" ? "Payment failed." : "Checkout cancelled.")
  expect(screen.getByRole("status")).toHaveTextContent(orderId)
  expect(verifyRequest).not.toHaveBeenCalled()
  const buy = screen.getByRole("button", { name: /Buy ₹500 worth/ })
  expect(buy).toBeEnabled()

  await user.click(buy)
  await user.click(screen.getByRole("button", { name: "Pay Now" }))
  expect(orderRequest).toHaveBeenCalledTimes(2)
  expect(orderRequest.mock.calls[1]?.[0].body).toBe(orderRequest.mock.calls[0]?.[0].body)
})
