export function getDemoConvexUrl() {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) throw new Error("Set NEXT_PUBLIC_CONVEX_URL before building the demo.");
  return url;
}
