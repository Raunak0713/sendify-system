/// <reference types="vite/client" />

import { auth } from "@clerk/nextjs/server";
import { fetchMutation, fetchQuery } from "convex/nextjs";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as dismiss } from "../../sendify-test/app/api/v1/delete-notifications/route";
import { POST as history } from "../../sendify-test/app/api/v1/get-notifications/route";
import { POST as send } from "../../sendify-test/app/api/v1/send-notifications/route";
import { api } from "../../sendify-test/convex/_generated/api";
import schema from "../../sendify-test/convex/schema";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("convex/nextjs", () => ({ fetchMutation: vi.fn(), fetchQuery: vi.fn() }));

const modules = import.meta.glob("../../sendify-test/convex/**/*.ts");

function signIn(subject: string | null) {
  vi.mocked(auth).mockResolvedValue({
    userId: subject,
    getToken: async () => subject,
  } as unknown as Awaited<ReturnType<typeof auth>>);
}

function request(path: string, body: string, contentType = "application/json") {
  return new Request(`http://localhost/api/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  });
}

async function checkResponse(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return response.json();
}

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://convex.fixture.test"));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it.each([
  { path: "send-notifications", handler: send },
  { path: "get-notifications", handler: history },
  { path: "delete-notifications", handler: dismiss },
])("enforces the shared error contract for $path", async ({ path, handler }) => {
  signIn(null);
  expect(await checkResponse(await handler(request(path, "{}")), 401)).toEqual({
    success: false, code: "UNAUTHENTICATED", error: "Sign in to continue",
  });

  signIn("fixture-recipient");
  expect(await checkResponse(await handler(request(path, "{}", "text/plain")), 415)).toEqual({
    success: false, code: "EXPECTED_JSON", error: "Expected application/json",
  });
  for (const body of ["[true]", "null", "{malformed", "{}"]) {
    expect(await checkResponse(await handler(request(path, body)), 400)).toMatchObject({
      success: false, code: "INVALID_REQUEST", error: expect.any(String),
    });
  }
  expect(fetchMutation).not.toHaveBeenCalled();
  expect(fetchQuery).not.toHaveBeenCalled();
});

it("keeps the accepted ID in storage, REST history and the inbox through dismissal", async () => {
  const backend = convexTest(schema, modules);
  const ownerSubject = "fixture-contract-owner";
  const recipientSubject = "fixture-contract-recipient";
  const owner = backend.withIdentity({ subject: ownerSubject });
  const recipient = backend.withIdentity({ subject: recipientSubject });
  const clients = new Map([[ownerSubject, owner], [recipientSubject, recipient]]);
  await owner.mutation(api.owner.createOwner, {});
  const { projectId } = await owner.mutation(api.project.createProject, { name: "Contract fixture" });

  vi.mocked(fetchQuery).mockImplementation((ref, ...args) => {
    const [input = {}, options] = args;
    return (clients.get(options?.token ?? "") ?? backend).query(ref, input);
  });
  vi.mocked(fetchMutation).mockImplementation((ref, ...args) => {
    const [input = {}, options] = args;
    return (clients.get(options?.token ?? "") ?? backend).mutation(ref, input);
  });

  const content = "Synthetic demo notification";
  signIn(ownerSubject);
  const accepted = await checkResponse(await send(request("send-notifications", JSON.stringify({
    projectId, userIds: [recipientSubject], content, buttonText: "View", buttonUrl: "https://example.test/demo",
  }))), 200);
  expect(accepted).toEqual({ success: true, notificationId: expect.any(String) });

  const { notificationId } = accepted;
  const stored = await backend.run(({ db }) => db.query("notifications").collect());
  expect(stored).toMatchObject([{ _id: notificationId, projectId, content }]);

  signIn(recipientSubject);
  const readHistory = () => history(request("get-notifications", JSON.stringify({ projectId })));
  const payload = await checkResponse(await readHistory(), 200);
  expect(payload).toEqual({
    success: true,
    notifications: [{
      _id: notificationId, _creationTime: expect.any(Number), projectId, content,
      buttonText: "View", buttonUrl: "https://example.test/demo",
    }],
    nextCursor: null,
  });
  expect((await recipient.query(api.member.getNotifications, { projectId })).notifications).toEqual(payload.notifications);

  const dismissRequest = () => request("delete-notifications", JSON.stringify({ projectId, notificationId }));
  expect(await checkResponse(await dismiss(dismissRequest()), 200)).toEqual({ success: true });
  expect(await checkResponse(await dismiss(dismissRequest()), 200)).toEqual({ success: true });
  expect(await checkResponse(await readHistory(), 200)).toEqual({ success: true, notifications: [], nextCursor: null });
  expect((await recipient.query(api.member.getNotifications, { projectId })).notifications).toEqual([]);

  vi.mocked(fetchQuery).mockRejectedValueOnce(new Error("inert upstream detail"));
  expect(await checkResponse(await readHistory(), 500)).toEqual({
    success: false, code: "UNAVAILABLE", error: "Unable to load notifications",
  });
});
