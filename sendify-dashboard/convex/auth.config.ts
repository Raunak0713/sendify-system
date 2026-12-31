import { readServiceOrigin } from "../lib/service-origin"

const issuer = readServiceOrigin(process.env.CLERK_JWT_ISSUER_DOMAIN, false)
if (!issuer) throw new Error("Set CLERK_JWT_ISSUER_DOMAIN to the HTTPS Clerk issuer on this Convex deployment.")

export default {
  providers: [{ domain: issuer, applicationID: "convex" }],
}
