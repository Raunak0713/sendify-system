import { type NextRequest, NextResponse } from "next/server";

/** Gives each browser its own made-up recipient, which it keeps until it closes. */
export function middleware(request: NextRequest) {
  const response = NextResponse.next();
  if (!request.cookies.has("example-visitor")) {
    response.cookies.set("example-visitor", `visitor-${crypto.randomUUID()}`, { httpOnly: true, sameSite: "strict", path: "/" });
  }
  return response;
}

export const config = { matcher: "/" };
