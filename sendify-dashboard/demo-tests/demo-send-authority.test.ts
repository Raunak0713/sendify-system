// @vitest-environment node
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { jsonToConvex } from "convex/values";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as send } from "../../sendify-test/app/api/v1/send-notifications/route";
import { api } from "../../sendify-test/convex/_generated/api";
import schema from "../../sendify-test/convex/schema";

const { auth, fetchMutation } = vi.hoisted(() => ({
  auth: vi.fn(),
  fetchMutation: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth }));
vi.mock("convex/nextjs", () => ({ fetchMutation }));

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts");
const aliceSubject = "fixture-alice";
const bobSubject = "fixture-bob";
const recipientSubject = "fixture-recipient";

async function setup() {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: aliceSubject });
  const bob = t.withIdentity({ subject: bobSubject });

  const { alpha, anotherAlpha, beta, aliceOwner } = await t.run(async ({ db }) => {
    const aliceOwner = await db.insert("owners", {
      clerkId: aliceSubject, name: "Alice", email: "alice@example.test", profileImg: "",
    });
    const bobOwner = await db.insert("owners", {
      clerkId: bobSubject, name: "Bob", email: "bob@example.test", profileImg: "",
    });
    const alpha = await db.insert("projects", { ownerId: aliceOwner, name: "Alpha", APIKEY: "fixture-alpha" });
    const anotherAlpha = await db.insert("projects", { ownerId: aliceOwner, name: "Another Alice project", APIKEY: "fixture-another-alpha" });
    const beta = await db.insert("projects", { ownerId: bobOwner, name: "Beta", APIKEY: "fixture-beta" });
    return { alpha, anotherAlpha, beta, aliceOwner };
  });

  fetchMutation.mockImplementation(async (ref, input, { token }) => {
    const caller = token === "alice-token" ? alice : token === "bob-token" ? bob : t;
    try {
      return await caller.mutation(ref, input);
    } catch (error) {
      // Match the HTTP client, which decodes the Convex error payload from the wire.
      if (error instanceof Error && "data" in error && typeof error.data === "string") {
        error.data = jsonToConvex(JSON.parse(error.data));
      }
      throw error;
    }
  });

  return { t, alice, bob, alpha, anotherAlpha, beta, aliceOwner };
}

function request(body: unknown, contentType = "application/json") {
  return new NextRequest("http://localhost/api/v1/send-notifications", {
    method: "POST",
    headers: { "Content-Type": contentType },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://convex.fixture.test");
});
afterEach(() => vi.unstubAllEnvs());

describe("demo send authorization", () => {
  it("forwards a Clerk Convex session and records the owning sender through the REST handler", async () => {
    const { t, alpha, beta, aliceOwner } = await setup();
    const input = { projectId: alpha, userIds: [recipientSubject], content: "Demo message" };
    auth.mockResolvedValue({ userId: null, getToken: vi.fn() });
    expect((await send(request(input))).status).toBe(401);
    expect(fetchMutation).not.toHaveBeenCalled();

    const getToken = vi.fn().mockResolvedValue("alice-token");
    auth.mockResolvedValue({ userId: aliceSubject, getToken });

    expect((await send(request(input, "text/plain"))).status).toBe(415);
    expect((await send(request({ ...input, projectId: beta }))).status).toBe(404);
    expect((await send(request({ ...input, buttonUrl: "javascript:example" }))).status).toBe(400);

    const externalFetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected external request"));
    try {
      const result = await send(request(input, "application/json; charset=UTF-8"));
      expect(result.status).toBe(200);
      const { notificationId } = await result.json();
      expect(getToken).toHaveBeenCalledWith({ template: "convex" });
      expect(await t.run(({ db }) => db.query("notifications").collect())).toEqual([
        expect.objectContaining({ _id: notificationId, projectId: alpha, senderOwnerId: aliceOwner, content: input.content }),
      ]);
      expect(externalFetch).not.toHaveBeenCalled();
    } finally {
      externalFetch.mockRestore();
    }
  });

  it("enforces send permission and the per-owner quota at the Convex boundary", async () => {
    const { t, alice, bob, alpha, anotherAlpha } = await setup();
    const input = { projectId: alpha, userIds: [recipientSubject], content: "Demo message" };
    await expect(t.mutation(api.notification.createNotifications, input)).rejects.toThrow("UNAUTHENTICATED");
    await expect(bob.mutation(api.notification.createNotifications, input)).rejects.toThrow("FORBIDDEN");
    await expect(alice.mutation(api.notification.createNotifications, { ...input, content: " " })).rejects.toThrow("INVALID_SEND");

    const userIds = Array.from({ length: 10 }, (_, index) => `fixture-recipient-${index}`);
    for (let iteration = 0; iteration < 5; iteration++) {
      await alice.mutation(api.notification.createNotifications, { ...input, userIds });
    }
    await expect(alice.mutation(api.notification.createNotifications, { ...input, projectId: anotherAlpha })).rejects.toThrow("SEND_LIMIT");

    const state = await t.run(async ({ db }) => ({
      notifications: await db.query("notifications").collect(),
      links: await db.query("notificationMembers").collect(),
      quotas: await db.query("demoSendQuotas").collect(),
    }));
    expect(state.notifications).toHaveLength(5);
    expect(state.links).toHaveLength(50);
    expect(state.quotas).toEqual([expect.objectContaining({ recipientsSent: 50 })]);
  });
});

it("links the same recipient subject to distinct project-scoped members and feeds", async () => {
  const { t, alice, bob, alpha, beta } = await setup();
  const { notificationId: alphaNotification } = await alice.mutation(api.notification.createNotifications, {
    projectId: alpha,
    userIds: [recipientSubject, recipientSubject],
    content: "Alpha message",
  });
  const { notificationId: betaNotification } = await bob.mutation(api.notification.createNotifications, {
    projectId: beta,
    userIds: [recipientSubject],
    content: "Beta message",
  });
  const { notificationId: anotherAlphaNotification } = await alice.mutation(api.notification.createNotifications, {
    projectId: alpha,
    userIds: [recipientSubject],
    content: "Another alpha message",
  });

  await t.run(async ({ db }) => {
    const members = await db.query("members").collect();
    expect(members).toEqual(expect.arrayContaining([
      expect.objectContaining({ projectId: alpha, developerUserId: recipientSubject }),
      expect.objectContaining({ projectId: beta, developerUserId: recipientSubject }),
    ]));
    expect(members).toHaveLength(2);

    const links = await db.query("notificationMembers").collect();
    expect(links.map((link) => link.notificationId).sort()).toEqual(
      [alphaNotification, betaNotification, anotherAlphaNotification].sort(),
    );
    for (const link of links) {
      const member = await db.get(link.memberId);
      const notification = await db.get(link.notificationId);
      expect(member?.projectId).toBe(notification?.projectId);
      expect(link.recipientSubject).toBe(member?.developerUserId);
    }
  });
});
