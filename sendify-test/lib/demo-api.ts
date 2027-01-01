import { ConvexError } from "convex/values";
import { NextResponse } from "next/server";
import { getConvexSessionToken } from "./convex-session";

const headers = { "Cache-Control": "no-store" };

const errors = {
  UNAUTHENTICATED: { status: 401, message: "Sign in to continue" },
  EXPECTED_JSON: { status: 415, message: "Expected application/json" },
  INVALID_REQUEST: { status: 400, message: "Invalid request" },
  PROJECT_NOT_FOUND: { status: 404, message: "Project not found" },
  IDEMPOTENCY_CONFLICT: { status: 409, message: "This idempotency key was used for a different send" },
  SEND_LIMIT: { status: 429, message: "Daily demo send limit reached" },
} as const;

type ErrorCode = keyof typeof errors;

export function demoApiSuccess<Result extends object>(result: Result) {
  return NextResponse.json({ success: true, ...result }, { headers });
}

export function demoApiError(code: ErrorCode, message: string = errors[code].message) {
  return NextResponse.json({ success: false, code, error: message }, { status: errors[code].status, headers });
}

export function withDemoSession(
  unavailableMessage: string,
  handler: (body: Record<string, unknown>, token: string) => Promise<Response>,
) {
  return async (request: Request) => {
    try {
      const token = await getConvexSessionToken();
      if (!token) return demoApiError("UNAUTHENTICATED");

      const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/json") return demoApiError("EXPECTED_JSON");

      const body: unknown = await request.json().catch(() => null);
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return demoApiError("INVALID_REQUEST", "Expected a JSON object");
      }

      return await handler(body as Record<string, unknown>, token);
    } catch (error) {
      if (error instanceof ConvexError) {
        const data = error.data;
        if (data === "Unauthorized") return demoApiError("UNAUTHENTICATED");
        if (typeof data === "object" && data !== null && "code" in data) {
          switch (data.code) {
            case "UNAUTHENTICATED":
              return demoApiError("UNAUTHENTICATED");
            case "FORBIDDEN":
              return demoApiError("PROJECT_NOT_FOUND");
            case "INVALID_SEND":
              return demoApiError("INVALID_REQUEST", "Invalid send request");
            case "INVALID_HISTORY":
              return demoApiError("INVALID_REQUEST", "Invalid history cursor or limit");
            case "IDEMPOTENCY_CONFLICT":
              return demoApiError("IDEMPOTENCY_CONFLICT");
            case "SEND_LIMIT":
              return demoApiError("SEND_LIMIT");
          }
        }
      }
      return NextResponse.json(
        { success: false, code: "UNAVAILABLE", error: unavailableMessage },
        { status: 500, headers },
      );
    }
  };
}

export function isDemoId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 128;
}
