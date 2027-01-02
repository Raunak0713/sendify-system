import { NextResponse } from "next/server"

const originHeader = "Access-Control-Allow-Origin"
const preflightVary = "Origin, Access-Control-Request-Method, Access-Control-Request-Headers"

function rejectOrigin() {
  return NextResponse.json({ success: false, error: "Origin not allowed" }, { status: 403 })
}

/** Dashboard session cookies are used by the same-origin dashboard. Server callers may omit Origin. */
export function rejectCrossOriginDashboardRequest(request: Request) {
  const origin = request.headers.get("Origin")
  return origin !== null && origin !== new URL(request.url).origin ? rejectOrigin() : null
}

function allowsEmbedOrigin(request: Request, origin: string) {
  if (origin === new URL(request.url).origin) return true

  const configured = process.env.SENDIFY_EMBED_ORIGINS?.split(",") ?? []
  return configured.some((entry) => {
    try {
      const url = new URL(entry.trim())
      return (url.protocol === "https:" || url.protocol === "http:") &&
        !url.username && !url.password && url.pathname === "/" &&
        !url.search && !url.hash && origin === url.origin
    } catch {
      return false
    }
  })
}

export function recipientPreflight(request: Request, allowedHeaders: readonly string[]) {
  const origin = request.headers.get("Origin")
  const method = request.headers.get("Access-Control-Request-Method")
  const requestedHeaders = request.headers.get("Access-Control-Request-Headers")
  const allowed = new Set(allowedHeaders.map((name) => name.toLowerCase()))
  const headers = { Vary: preflightVary }

  if (!origin || !allowsEmbedOrigin(request, origin) || method !== "POST" ||
      (requestedHeaders && !requestedHeaders.split(",").every((name) => allowed.has(name.trim().toLowerCase())))) {
    return new NextResponse(null, { status: 403, headers })
  }

  return new NextResponse(null, {
    status: 204,
    headers: {
      ...headers,
      [originHeader]: origin,
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": allowedHeaders.join(", "),
    },
  })
}

export async function recipientResponse(request: Request, handle: () => Promise<NextResponse>) {
  const origin = request.headers.get("Origin")
  if (origin !== null && !allowsEmbedOrigin(request, origin)) {
    const denied = rejectOrigin()
    denied.headers.append("Vary", "Origin")
    return denied
  }

  const response = await handle()
  response.headers.append("Vary", "Origin")
  if (origin !== null) {
    response.headers.set(originHeader, origin)
    // Lets the embedded feed report a support reference for a failed request.
    response.headers.set("Access-Control-Expose-Headers", "X-Request-Id")
  }
  return response
}
