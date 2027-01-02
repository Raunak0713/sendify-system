import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { usePaginatedQuery, useQuery } from "convex/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import BillingPage from "../app/(main)/dashboard/billing/page"
import { calculateNotifications, NOTIFICATION_PACKS } from "../lib/constants"

vi.mock("convex/react", () => ({ usePaginatedQuery: vi.fn(), useQuery: vi.fn() }))

type RazorpayConstructor = NonNullable<typeof window.Razorpay>
type RazorpayOptions = ConstructorParameters<RazorpayConstructor>[0]

const orderId = "order_checkout_fixture"
const reference = "sf_checkout_fixture"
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
  vi.mocked(usePaginatedQuery).mockReturnValue({ results: [], status: "Exhausted", isLoading: false, loadMore: vi.fn() })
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
    const pack = NOTIFICATION_PACKS.find((candidate) => candidate.id === quote.packId)
    const amount: number = pack?.amountPaise ?? quote.amountPaise
    if (!Number.isSafeInteger(amount)) throw new Error("Invalid fixture quote")
    return Response.json({
      success: true,
      orderId,
      reference,
      keyId: "rzp_test_fixture",
      amount,
      currency: "INR",
      notifications: pack?.notifications ?? calculateNotifications(amount / 100),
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
  expect(screen.getByRole("status")).toHaveTextContent(reference)
  expect(screen.getByRole("button", { name: "Check payment status" })).toBeEnabled()
  expect(screen.getByRole("button", { name: /Buy ₹500 worth/ })).toBeDisabled()
  expect(orderRequest).toHaveBeenCalledOnce()
}

it("names the amount controls and quotes the same rupees from the slider and direct input", async () => {
  const user = userEvent.setup()
  render(<BillingPage />)
  const slider = screen.getByRole("slider", { name: "Adjust custom amount in rupees" })
  const input = screen.getByLabelText("Custom amount in rupees")
  expect(slider).toHaveValue("500")
  expect(slider).toHaveAttribute("min", "100")
  expect(slider).toHaveAttribute("max", "100000")
  expect(slider).toHaveAttribute("aria-valuetext", "500 rupees")
  expect(slider).toHaveAccessibleDescription("Enter a whole amount from ₹100 to ₹1,00,000.")

  fireEvent.change(slider, { target: { value: "101" } })
  expect(input).toHaveValue("101")
  expect(slider).toHaveAttribute("aria-valuetext", "101 rupees")
  fireEvent.change(slider, { target: { value: "102" } })
  expect(input).toHaveValue("102")
  expect(slider).toHaveAttribute("aria-valuetext", "102 rupees")

  for (const pack of NOTIFICATION_PACKS) {
    await user.tab()
    expect(document.activeElement).toHaveTextContent(pack.notifications.toLocaleString("en-IN"))
  }
  await user.tab()
  expect(slider).toHaveFocus()
  await user.tab()
  expect(input).toHaveFocus()
  await user.keyboard("{Control>}a{/Control}750")
  expect(slider).toHaveValue("750")
  expect(slider).toHaveAttribute("aria-valuetext", "750 rupees")
  await user.tab()
  expect(screen.getByRole("button", { name: /Buy ₹750 worth/ })).toHaveFocus()
  await user.keyboard("{Enter}")
  const review = screen.getByRole("dialog", { name: "Confirm Purchase" })
  expect(within(review).getByText("₹750")).toBeVisible()
  expect(within(review).getByText("11,518")).toBeVisible()
})

function checkoutScript() {
  const script = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]')
  expect(script).toBeInstanceOf(HTMLScriptElement)
  return script as HTMLScriptElement
}

it("keeps the reviewed quote and waits for a delayed checkout script", async () => {
  const user = userEvent.setup()
  const Razorpay = window.Razorpay
  vi.stubGlobal("Razorpay", undefined)
  render(<BillingPage />)

  await user.click(screen.getByRole("button", { name: /Buy ₹500 worth/ }))
  const review = within(screen.getByRole("dialog", { name: "Confirm Purchase" }))
  const pay = review.getByRole("button", { name: "Pay Now" })
  expect(review.getByRole("status")).toHaveTextContent("Loading Razorpay checkout")
  expect(pay).toBeDisabled()
  await user.click(pay)
  expect(orderRequest).not.toHaveBeenCalled()

  vi.stubGlobal("Razorpay", Razorpay)
  fireEvent.load(checkoutScript())
  expect(pay).toBeEnabled()
  await user.click(pay)
  expect(orderRequest).toHaveBeenCalledOnce()
  expect(providerOptions.amount).toBe(50000)
  expect(providerOpen).toHaveBeenCalledOnce()
})

it("retries a blocked checkout script and reuses the order intent after an uncertain response", async () => {
  const user = userEvent.setup()
  const Razorpay = window.Razorpay
  vi.stubGlobal("Razorpay", undefined)
  orderRequest.mockRejectedValueOnce(new DOMException("Deadline exceeded", "TimeoutError"))
  render(<BillingPage />)

  const input = screen.getByRole("textbox", { name: "Custom amount in rupees" })
  await user.clear(input)
  await user.type(input, "750")
  const buy = screen.getByRole("button", { name: /Buy ₹750 worth/ })
  await user.click(buy)
  const review = within(screen.getByRole("dialog", { name: "Confirm Purchase" }))
  const pay = review.getByRole("button", { name: "Pay Now" })
  const blocked = checkoutScript()
  fireEvent.error(blocked)
  expect(review.getByRole("status")).toHaveTextContent("Razorpay checkout could not load")
  expect(pay).toBeDisabled()
  await user.click(pay)
  expect(orderRequest).not.toHaveBeenCalled()

  await user.click(review.getByRole("button", { name: "Retry loading Razorpay" }))
  const retry = checkoutScript()
  expect(blocked.isConnected).toBe(false)
  expect(retry).not.toBe(blocked)
  expect(pay).toBeDisabled()
  vi.stubGlobal("Razorpay", Razorpay)
  fireEvent.load(retry)
  expect(review.getByText("₹750")).toBeVisible()
  await user.click(pay)

  expect(screen.getByRole("status")).toHaveTextContent("Checkout could not be opened.")
  expect(providerOpen).not.toHaveBeenCalled()
  await user.click(buy)
  await user.click(screen.getByRole("button", { name: "Pay Now" }))
  expect(orderRequest).toHaveBeenCalledTimes(2)
  expect(orderRequest.mock.calls[1]?.[0].body).toBe(orderRequest.mock.calls[0]?.[0].body)
  expect(providerOptions.amount).toBe(75000)
  expect(providerOpen).toHaveBeenCalledOnce()
})

it("offers a retry when checkout script loading stalls", async () => {
  vi.useFakeTimers()
  vi.stubGlobal("Razorpay", undefined)
  try {
    render(<BillingPage />)
    fireEvent.click(screen.getByRole("button", { name: /Buy ₹500 worth/ }))
    act(() => vi.advanceTimersByTime(15_000))
    const review = within(screen.getByRole("dialog", { name: "Confirm Purchase" }))
    expect(review.getByRole("status")).toHaveTextContent("Razorpay checkout could not load")
    expect(review.getByRole("button", { name: "Pay Now" })).toBeDisabled()
    expect(review.getByRole("button", { name: "Retry loading Razorpay" })).toBeEnabled()
    expect(orderRequest).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it("uses only the currently valid custom amount and hides the stale quote", async () => {
  const user = userEvent.setup()
  render(<BillingPage />)
  const input = screen.getByRole("textbox", { name: "Custom amount in rupees" })
  expect(input).toHaveValue("500")
  expect(screen.getByRole("button", { name: /Buy ₹500 worth/ })).toBeEnabled()
  expect(screen.getByText("7,018")).toBeInTheDocument()
  expect(screen.getByText("₹71.25 per 1,000 notifications")).toBeVisible()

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
  expect(screen.getByText("11,518")).toBeVisible()
  expect(screen.getByText("₹65.12 per 1,000 notifications")).toBeVisible()
  await user.click(screen.getByRole("button", { name: /Buy ₹750 worth/ }))
  const dialog = screen.getByRole("dialog", { name: "Confirm Purchase" })
  expect(within(dialog).getByText("₹750")).toBeInTheDocument()
  expect(within(dialog).getByText("11,518")).toBeInTheDocument()
  expect(within(dialog).getByText("₹65.12 per 1,000 notifications")).toBeVisible()
  await user.click(within(dialog).getByRole("button", { name: "Pay Now" }))

  expect(orderRequest).toHaveBeenCalledOnce()
  expect(JSON.parse(String(orderRequest.mock.calls[0]?.[0].body))).toMatchObject({
    quote: { amountPaise: 75000 },
  })
  expect(providerOptions).toMatchObject({
    order_id: orderId, amount: 75000, currency: "INR", description: "11,518 notifications",
  })
})

it.each([
  ["pack-1000", "₹99", "1,000", "₹99 per 1,000 notifications", 9900],
  ["pack-3000", "₹249", "3,000", "₹83 per 1,000 notifications", 24900],
  ["pack-7000", "₹499", "7,000", "₹71.29 per 1,000 notifications", 49900],
  ["pack-16000", "₹999", "16,000", "₹62.44 per 1,000 notifications", 99900],
])("shows the %s quote and uses the same amount at checkout", async (packId, amount, count, rate, amountPaise) => {
  const user = userEvent.setup()
  render(<BillingPage />)
  const trigger = screen.getByRole("button", { name: new RegExp(`^.*${amount} ${count}`) })
  expect(within(trigger).getByText(rate)).toBeVisible()
  await user.click(trigger)

  const review = screen.getByRole("dialog", { name: "Confirm Purchase" })
  expect(within(review).getByText(amount)).toBeVisible()
  expect(within(review).getByText(count)).toBeVisible()
  expect(within(review).getByText(rate)).toBeVisible()
  await user.keyboard("{Escape}")
  await waitFor(() => expect(trigger).toHaveFocus())
  expect(orderRequest).not.toHaveBeenCalled()

  await user.keyboard("{Enter}")
  await user.click(screen.getByRole("button", { name: "Pay Now" }))
  expect(JSON.parse(String(orderRequest.mock.calls[0]?.[0].body))).toMatchObject({ quote: { packId } })
  expect(providerOptions).toMatchObject({
    amount: amountPaise, currency: "INR", description: `${count} notifications`,
  })
})

it("keeps checkout controls disabled while a provider order is opening", async () => {
  const user = userEvent.setup()
  let resolveOrder: (response: Response) => void = () => {}
  orderRequest.mockImplementationOnce(() => new Promise((resolve) => { resolveOrder = resolve }))
  render(<BillingPage />)
  const buy = screen.getByRole("button", { name: /Buy ₹500 worth/ })
  await user.click(buy)
  await user.click(screen.getByRole("button", { name: "Pay Now" }))

  expect(screen.getByRole("status")).toHaveTextContent("Opening Razorpay")
  expect(buy).toBeDisabled()
  expect(providerOpen).not.toHaveBeenCalled()
  await user.click(buy)
  expect(orderRequest).toHaveBeenCalledOnce()

  await act(async () => resolveOrder(Response.json({
    success: true, orderId, reference, keyId: "rzp_test_fixture", amount: 50000, currency: "INR", notifications: 7018,
  })))
  expect(screen.getByRole("status")).toHaveTextContent("Checkout is open in Razorpay.")
  expect(providerOpen).toHaveBeenCalledOnce()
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
  expect(screen.getByRole("status")).toHaveTextContent(reference)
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
  expect(screen.getByRole("status")).toHaveTextContent(reference)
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
  expect(screen.getByRole("status")).toHaveTextContent(reference)
  expect(verifyRequest).not.toHaveBeenCalled()
  const buy = screen.getByRole("button", { name: /Buy ₹500 worth/ })
  expect(buy).toBeEnabled()
  expect(buy).toHaveFocus()

  await user.keyboard("{Enter}")
  await user.click(screen.getByRole("button", { name: "Pay Now" }))
  expect(orderRequest).toHaveBeenCalledTimes(2)
  expect(orderRequest.mock.calls[1]?.[0].body).toBe(orderRequest.mock.calls[0]?.[0].body)
})

it("starts the review at the quote and scrolls each focused control into a short window", async () => {
  const scrolled: string[] = []
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function () { scrolled.push(this.textContent ?? "") }
  try {
    const user = userEvent.setup()
    render(<BillingPage />)
    const pack = screen.getByRole("button", { name: /3,000 notifications/ })
    await user.click(pack)
    const dialog = screen.getByRole("dialog")
    expect(dialog).toHaveFocus()
    expect(dialog).toHaveClass("overflow-y-auto", "max-h-[calc(100dvh-2rem)]")
    expect(scrolled).toEqual([])

    await user.tab()
    expect(within(dialog).getByRole("button", { name: "Pay Now" })).toHaveFocus()
    expect(scrolled).toEqual(["Pay Now"])

    await user.keyboard("{Escape}")
    await waitFor(() => expect(pack).toHaveFocus())
  } finally {
    Element.prototype.scrollIntoView = original
  }
})

it("uses the same columns while loading as when the packs appear", () => {
  const columns = (element: Element) => element.className.split(" ").filter((name) => name.includes("grid-cols")).sort()
  vi.mocked(useQuery).mockReturnValue(undefined)
  const { container, rerender } = render(<BillingPage />)
  const loading = columns(container.querySelector(".grid")!)
  vi.mocked(useQuery).mockReturnValue(null)
  rerender(<BillingPage />)
  expect(loading).toEqual(columns(screen.getByRole("button", { name: /3,000 notifications/ }).parentElement!))
})
