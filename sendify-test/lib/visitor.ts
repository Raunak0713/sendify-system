import "server-only";
import { cookies } from "next/headers";

/** The made-up recipient that middleware.ts gave this browser. */
export async function getVisitor() {
  return (await cookies()).get("example-visitor")?.value ?? null;
}
