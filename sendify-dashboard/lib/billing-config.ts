export function isBillingEnabled() {
  return process.env.NEXT_PUBLIC_SENDIFY_BILLING_ENABLED !== "false"
}
