import assert from "node:assert/strict";
import { test } from "node:test";
import { forgetSession, forgetUser, rememberedUser, rememberUser, SESSION_TTL_MS } from "../lib/appwrite/session-cache";

test("a verified session is remembered for a minute, then asked about again", () => {
  const now = 1_000_000;
  rememberUser("secret-a", { $id: "u1", name: "A" }, now);
  assert.deepEqual(rememberedUser("secret-a", now + SESSION_TTL_MS - 1), { $id: "u1", name: "A" });
  assert.equal(rememberedUser("secret-a", now + SESSION_TTL_MS), undefined);
  assert.equal(rememberedUser("another-secret", now), undefined);
});

test("signing out or changing the account forgets it at once", () => {
  const now = Date.now();
  rememberUser("secret-b", { $id: "u2" }, now);
  rememberUser("secret-c", { $id: "u2" }, now);
  rememberUser("secret-d", { $id: "u3" }, now);
  forgetSession("secret-b");
  assert.equal(rememberedUser("secret-b", now), undefined);
  assert.ok(rememberedUser("secret-c", now));
  forgetUser("u2");
  assert.equal(rememberedUser("secret-c", now), undefined);
  assert.ok(rememberedUser("secret-d", now), "another member's session is untouched");
});
