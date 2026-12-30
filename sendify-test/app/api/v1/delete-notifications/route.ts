import { fetchMutation } from "convex/nextjs";
import { ConvexError } from "convex/values";
import { NextResponse } from "next/server";
import { api } from "../../../../convex/_generated/api";
import { getConvexSessionToken } from "../../../../lib/convex-session";

const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  try {
    const token = await getConvexSessionToken();
    if (!token) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers });
    }

    const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (contentType !== "application/json") {
      return NextResponse.json({ success: false, error: "Expected application/json" }, { status: 415, headers });
    }

    const body = await request.json().catch(() => null);
    if (typeof body?.projectId !== "string" || !body.projectId ||
        typeof body.notificationId !== "string" || !body.notificationId) {
      return NextResponse.json(
        { success: false, error: "projectId and notificationId are required" },
        { status: 400, headers },
      );
    }

    await fetchMutation(api.member.dismissNotification, {
      projectId: body.projectId,
      notificationId: body.notificationId,
    }, { token });

    return NextResponse.json({ success: true }, { headers });
  } catch (error) {
    if (error instanceof ConvexError && error.data === "Unauthorized") {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers });
    }
    return NextResponse.json({ success: false, error: "Unable to dismiss notification" }, { status: 500, headers });
  }
}
