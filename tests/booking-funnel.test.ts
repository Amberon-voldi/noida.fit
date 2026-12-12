import assert from "node:assert/strict";
import { test } from "node:test";
import { quickSignupSchema } from "../components/auth/validation";

test("booking without a password needs both consents, ticked separately", () => {
  const base = { name: "Asha Rao", email: "asha@example.com", phone: "9876543210" };
  assert.ok(quickSignupSchema.safeParse({ ...base, acceptTerms: true, acceptPrivacy: true }).success);
  assert.equal(quickSignupSchema.safeParse({ ...base, acceptTerms: true }).success, false);
  assert.equal(quickSignupSchema.safeParse({ ...base, acceptTerms: true, acceptPrivacy: false }).success, false);
  assert.equal(quickSignupSchema.safeParse({ ...base, acceptTerms: true, acceptPrivacy: true, password: "x" }).success, false);
});
