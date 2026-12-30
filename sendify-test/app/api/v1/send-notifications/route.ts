import { fetchMutation } from "convex/nextjs";
import { ConvexError } from "convex/values";
import { type NextRequest, NextResponse } from "next/server";
import { api } from "../../../../convex/_generated/api";
import { parseDemoSendInput } from "../../../../convex/demoSendInput";
import { getConvexSessionToken } from "../../../../lib/convex-session";

export async function POST(req: NextRequest) {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return NextResponse.json({ success: false, error: "Expected a JSON request" }, { status: 415 });
  }

  try {
    const token = await getConvexSessionToken();
    if (!token) {
      return NextResponse.json({ success: false, error: "Sign in to send" }, { status: 401 });
    }

    const input = parseDemoSendInput(await req.json().catch(() => null));
    if (!input) {
      return NextResponse.json({ success: false, error: "Invalid send request" }, { status: 400 });
    }

    const result = await fetchMutation(api.notification.createNotifications, input, { token });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof ConvexError && typeof error.data === "object" && error.data !== null && "code" in error.data) {
      switch (error.data.code) {
        case "UNAUTHENTICATED":
          return NextResponse.json({ success: false, error: "Sign in to send" }, { status: 401 });
        case "FORBIDDEN":
          return NextResponse.json({ success: false, error: "Project not found" }, { status: 404 });
        case "INVALID_SEND":
          return NextResponse.json({ success: false, error: "Invalid send request" }, { status: 400 });
        case "SEND_LIMIT":
          return NextResponse.json({ success: false, error: "Daily demo send limit reached" }, { status: 429 });
      }
    }
    return NextResponse.json({ success: false, error: "Failed to accept notification" }, { status: 500 });
  }
}
