const clerkIssuer = process.env.CLERK_JWT_ISSUER_DOMAIN?.trim();

if (!clerkIssuer) {
  throw new Error("Set CLERK_JWT_ISSUER_DOMAIN on the demo Convex deployment.");
}

export default {
  providers: [
    {
      domain: clerkIssuer,
      applicationID: "convex",
    },
  ],
};
