import { getVisitor } from "@/lib/visitor";
import { projectId, sandboxOrigin, sendKey } from "@/sandbox/config.mjs";

const headers = { "Cache-Control": "no-store" };

/** Issues a short-lived session that can read only this visitor's inbox. */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) return new Response(null, { status: 403, headers });

  const visitor = await getVisitor();
  if (!visitor) return new Response(null, { status: 401, headers });

  try {
    const response = await fetch(`${sandboxOrigin()}/api/v1/recipient-session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": sendKey, "x-project-id": projectId },
      body: JSON.stringify({ projectId, developerUserId: visitor }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return new Response(null, { status: 502, headers });
    const { recipientSession, expiresAt } = await response.json();
    return Response.json({ recipientSession, expiresAt }, { headers });
  } catch {
    return new Response(null, { status: 502, headers });
  }
}
