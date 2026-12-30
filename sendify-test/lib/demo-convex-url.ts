export function getDemoConvexUrl() {
  const configuredUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

  if (!configuredUrl) {
    throw new Error("Set NEXT_PUBLIC_CONVEX_URL before building the demo.");
  }

  const url = URL.canParse(configuredUrl) ? new URL(configuredUrl) : null;
  if (
    !url ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username || url.password || url.pathname !== "/" || url.search || url.hash
  ) {
    throw new Error("Set NEXT_PUBLIC_CONVEX_URL to the HTTP(S) origin of the demo Convex deployment.");
  }

  return url.origin;
}
