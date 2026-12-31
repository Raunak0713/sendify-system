/** Service routes accept an HTTPS origin or an HTTP loopback origin for local fixtures. */
export function readServiceOrigin(value: string | undefined, allowLoopback = true) {
  if (!value?.trim()) return null
  try {
    const url = new URL(value.trim())
    const localHttp = allowLoopback && url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    if (url.protocol !== "https:" && !localHttp ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null
    return url.origin
  } catch {
    return null
  }
}
