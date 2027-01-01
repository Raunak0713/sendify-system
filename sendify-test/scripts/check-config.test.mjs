import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkConfig } from "./check-config.mjs";

const publishableKey = (host) => `pk_test_${Buffer.from(`${host}$`).toString("base64")}`;
const valid = {
  NEXT_PUBLIC_CONVEX_URL: "https://fixture.convex.cloud",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: publishableKey("clerk.fixture.test"),
  CLERK_SECRET_KEY: "sk_test_fixture-secret",
  CLERK_JWT_ISSUER_DOMAIN: "https://clerk.fixture.test",
};

test("accepts settings from one Clerk instance", () => {
  assert.deepEqual(checkConfig(valid), []);
});

test("names every missing setting", () => {
  assert.deepEqual(checkConfig({}), Object.keys(valid).map((name) => `${name} is not set.`));
});

test("explains a mismatched issuer without printing configured values", () => {
  const problems = checkConfig({ ...valid, CLERK_JWT_ISSUER_DOMAIN: "https://other.fixture.test" });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /different Clerk instances/);

  const invalid = checkConfig({
    NEXT_PUBLIC_CONVEX_URL: "wss://secret-convex.test",
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_secretvalue",
    CLERK_SECRET_KEY: "secretvalue",
    CLERK_JWT_ISSUER_DOMAIN: "http://secret-issuer.test",
  }).join("\n");
  assert.equal(invalid.split("\n").length, 4);
  assert.doesNotMatch(invalid, /secret-|secretvalue/);
});

test("rejects a live key paired with a test key", () => {
  assert.match(checkConfig({ ...valid, CLERK_SECRET_KEY: "sk_live_fixture" })[0], /mix test and live/);
});

test("the template lists every required setting without values", () => {
  const template = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  for (const name of Object.keys(valid)) assert.match(template, new RegExp(`^${name}=$`, "m"));
});
