import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { projectId, sandboxOrigin, sendKey } from "../sandbox/config.mjs";
import { retention, startSandbox } from "../sandbox/server.mjs";

const owner = { "x-api-key": sendKey, "x-project-id": projectId };

function client(origin) {
  const post = async (path, headers, body) => {
    const response = await fetch(`${origin}/api/v1/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return {
    post,
    send: (recipient, content) => post("send-notifications", { ...owner, "idempotency-key": randomUUID() }, { userIds: [recipient], content }),
    async open(recipient) {
      const { body } = await post("recipient-session", owner, { projectId, developerUserId: recipient });
      const bearer = { Authorization: `Bearer ${body.recipientSession}` };
      return {
        read: async () => (await post("get-notifications", bearer)).body.notifications?.map(({ content }) => content),
        dismiss: (notificationId) => post("delete-notifications", bearer, { notificationId }),
      };
    },
  };
}

test("accepts only an address on this computer", () => {
  assert.equal(sandboxOrigin("http://localhost:4010"), "http://localhost:4010");
  for (const value of ["https://sendify.example.test", "http://192.168.1.4:4010", "http://127.0.0.1:4010/api", "http://user@127.0.0.1:4010", "127.0.0.1:4010"]) {
    assert.throws(() => sandboxOrigin(value), /SENDIFY_SANDBOX_URL/, value);
  }
});

test("reads and sends nothing without a credential, and keeps each inbox separate", async (context) => {
  const sandbox = await startSandbox({});
  context.after(sandbox.close);
  const api = client(sandbox.origin);

  for (const path of ["send-notifications", "recipient-session", "get-notifications", "delete-notifications"]) {
    const refused = await api.post(path, {}, { projectId, userIds: ["alice"], developerUserId: "alice", content: "No", notificationId: "any" });
    assert.equal(refused.status, 401, path);
  }
  assert.deepEqual(sandbox.counts(), { notifications: 0, sends: 0, sessions: 0 });

  const { body: { notificationId } } = await api.send("alice", "For Alice");
  const [alice, bob] = [await api.open("alice"), await api.open("bob")];
  await bob.dismiss(notificationId);
  assert.deepEqual(await bob.read(), []);
  assert.deepEqual(await alice.read(), ["For Alice"]);
  await alice.dismiss(notificationId);
  assert.deepEqual(await alice.read(), []);
  assert.equal(sandbox.counts().notifications, 0, "A dismissed notification kept its text");
});

test("deletes expired text, retry keys, and sessions, and keeps newer visitors' data", async (context) => {
  context.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.UTC(2027, 0, 1) });
  const sandbox = await startSandbox({});
  context.after(sandbox.close);
  const api = client(sandbox.origin);

  await api.send("early", "Early");
  const early = await api.open("early");
  context.mock.timers.tick(retention / 2);
  await api.send("late", "Late");
  const late = await api.open("late");

  context.mock.timers.tick(retention / 2 - 1);
  assert.deepEqual(await early.read(), ["Early"]);
  assert.deepEqual(sandbox.counts(), { notifications: 2, sends: 2, sessions: 2 });

  context.mock.timers.tick(1);
  assert.deepEqual(sandbox.counts(), { notifications: 1, sends: 1, sessions: 1 });
  assert.equal(await early.read(), undefined);
  assert.deepEqual(await late.read(), ["Late"]);

  context.mock.timers.tick(retention);
  assert.deepEqual(sandbox.counts(), { notifications: 0, sends: 0, sessions: 0 });
});

test("stops one copy without affecting another", async (context) => {
  const [retired, kept] = [await startSandbox({}), await startSandbox({})];
  context.after(kept.close);
  for (const { origin } of [retired, kept]) await client(origin).send("reader", `Sent to ${origin}`);
  await retired.close();
  await assert.rejects(fetch(retired.origin));
  assert.deepEqual(await (await client(kept.origin).open("reader")).read(), [`Sent to ${kept.origin}`]);
});
