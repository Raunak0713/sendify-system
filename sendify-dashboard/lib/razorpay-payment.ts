import { createHmac, timingSafeEqual } from "node:crypto"
import { z } from "zod"

const orderId = z.string().regex(/^order_[a-zA-Z0-9]{1,64}$/)
const razorpayPaymentId = z.string().regex(/^pay_[a-zA-Z0-9]{1,64}$/)
export const razorpayCheckoutCallback = z.object({
  razorpay_order_id: orderId,
  razorpay_payment_id: razorpayPaymentId,
  razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/i),
})

const providerPayment = z.object({
  id: razorpayPaymentId,
  entity: z.literal("payment"),
  order_id: orderId.nullable(),
  amount: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  status: z.enum(["created", "authorized", "captured", "refunded", "failed"]),
  captured: z.boolean(),
  amount_refunded: z.number().int().nonnegative(),
}).refine(({ amount, amount_refunded }) => amount_refunded <= amount)

export function verifyRazorpaySignature(payload: string | Buffer, signature: string | null, secret: string): boolean {
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return false

  const expected = createHmac("sha256", secret).update(payload).digest()
  return timingSafeEqual(expected, Buffer.from(signature, "hex"))
}

export async function fetchRazorpayPayment(paymentId: string, keyId: string, keySecret: string) {
  const credentials = Buffer.from(`${keyId}:${keySecret}`).toString("base64")
  const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Basic ${credentials}` },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  })
  if (!response.ok) throw new Error("Razorpay payment lookup failed")
  return providerPayment.parse(await response.json())
}

export const razorpayWebhook = z.object({
  event: z.string(),
  payload: z.object({
    payment: z.object({ entity: z.unknown() }).optional(),
    refund: z.object({ entity: z.unknown() }).optional(),
  }),
})

const processedRefund = z.object({
  entity: z.literal("refund"),
  payment_id: razorpayPaymentId,
  status: z.literal("processed"),
  amount: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
})

export function readRazorpayWebhookPayment(webhook: z.infer<typeof razorpayWebhook>) {
  const payment = providerPayment.safeParse(webhook.payload.payment?.entity)
  if (!payment.success) return null

  const { id, order_id, amount, currency, captured, status, amount_refunded } = payment.data
  if (webhook.event === "refund.processed") {
    const refund = processedRefund.safeParse(webhook.payload.refund?.entity)
    if (
      !refund.success ||
      refund.data.payment_id !== id ||
      refund.data.currency !== currency ||
      refund.data.amount > amount_refunded ||
      (status !== "refunded" && (status !== "captured" || !captured))
    ) return null

    return { id, order_id, amount, currency, status: "refunded" as const, amount_refunded }
  }

  if (
    (status !== "authorized" && status !== "captured" && status !== "failed") ||
    webhook.event !== `payment.${status}` ||
    (status === "captured" && !captured)
  ) return null

  return { id, order_id, amount, currency, status, amount_refunded }
}
