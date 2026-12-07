import assert from "node:assert/strict";
import { test } from "node:test";
import { finishBookingEmail } from "../lib/email/finish-booking";
import { quickSignupSchema } from "../components/auth/validation";

test("the finish-booking reminder links back to the booking and escapes what it shows", () => {
  const email = finishBookingEmail({ event: { slug: "sunrise-5k", title: "Run <fast>", date: "2026-12-13", startTime: "06:00 AM", venueName: "Stadium", sector: "Sector 21" }, name: "Asha Rao", amount: 29900, heldUntil: "6:42 pm" });
  assert.match(email.html, /\/event\/sunrise-5k\?book=1/);
  assert.match(email.html, /Run &lt;fast&gt;/);
  assert.doesNotMatch(email.html, /<fast>/);
  assert.match(email.html, /Hi Asha/);
  assert.match(email.subject, /still held/);
});

test("booking without a password needs both consents, ticked separately", () => {
  const base = { name: "Asha Rao", email: "asha@example.com", phone: "9876543210" };
  assert.ok(quickSignupSchema.safeParse({ ...base, acceptTerms: true, acceptPrivacy: true }).success);
  assert.equal(quickSignupSchema.safeParse({ ...base, acceptTerms: true }).success, false);
  assert.equal(quickSignupSchema.safeParse({ ...base, acceptTerms: true, acceptPrivacy: false }).success, false);
  assert.equal(quickSignupSchema.safeParse({ ...base, acceptTerms: true, acceptPrivacy: true, password: "x" }).success, false);
});
