import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { sendIdempotencyKeySchema, sendNotificationsApiSchema } from "@/lib/validations";

// Read the published limits, so a change to either the guide or the schema fails here.
const reference = readFileSync(resolve(__dirname, "../../sendify-docs/reference.mdx"), "utf8");
function documented(pattern: RegExp) {
  const value = Number(pattern.exec(reference)?.[1]);
  expect(value, `reference.mdx no longer states ${pattern}`).toBeGreaterThan(0);
  return value;
}

const base = { projectId: "project", userIds: ["recipient"], content: "Hello" };
const accepts = (fields: object) => sendNotificationsApiSchema.safeParse({ ...base, ...fields }).success;
const action = (label: number, url: number) => ({
  buttonText: "a".repeat(label),
  buttonUrl: "https://app.example/".padEnd(url, "a"),
});

describe("documented send limits", () => {
  const recipients = documented(/`userIds` \| Yes \| 1–(\d+) recipient IDs/);
  const recipientLength = documented(/nonblank string of up to (\d+) characters/);
  const content = documented(/`content` \| Yes \| 1–(\d+) characters/);
  const label = documented(/`buttonText` \| With `buttonUrl` \| Up to (\d+) characters/);
  const url = documented(/`buttonUrl` \| With `buttonText` \| Up to (\d+) characters/);
  const key = documented(/`idempotencyKey` \| No \| 1–(\d+) letters/);

  test.each([
    ["recipients", (extra: number) => ({ userIds: Array.from({ length: recipients + extra }, (_, index) => `r${index}`) })],
    ["recipient ID", (extra: number) => ({ userIds: ["a".repeat(recipientLength + extra)] })],
    ["content", (extra: number) => ({ content: "a".repeat(content + extra) })],
    ["button text", (extra: number) => action(label + extra, 30)],
    ["button URL", (extra: number) => action(5, url + extra)],
  ])("accepts the %s limit and rejects one more", (_name, fields) => {
    expect(accepts(fields(0))).toBe(true);
    expect(accepts(fields(1))).toBe(false);
  });

  test("applies the documented idempotency key format", () => {
    expect(sendIdempotencyKeySchema.safeParse("a".repeat(key)).success).toBe(true);
    expect(sendIdempotencyKeySchema.safeParse("a".repeat(key + 1)).success).toBe(false);
    expect(sendIdempotencyKeySchema.safeParse("auction-live:A_1.2").success).toBe(true);
    expect(sendIdempotencyKeySchema.safeParse("has space").success).toBe(false);
  });

  test("applies the documented link and pairing rules", () => {
    expect(accepts({ buttonText: "Open" })).toBe(false);
    expect(accepts({ buttonUrl: "https://app.example/" })).toBe(false);
    for (const buttonUrl of ["/relative", "javascript:alert(1)", "https://user:pass@app.example/", "https://app.example/a b"]) {
      expect(accepts({ buttonText: "Open", buttonUrl })).toBe(false);
    }
    expect(accepts({ buttonText: "Open", buttonUrl: "http://app.example/" })).toBe(true);
  });
});
