import assert from "node:assert/strict";
import test from "node:test";
import { spotConfirmedEmail, type SpotConfirmedInput } from "@/lib/email/spot-confirmed";
import { gstIncluded } from "@/lib/gst";

test("GST is broken out of the price, and both parts always add back up to what was paid", () => {
  assert.deepEqual(gstIncluded(14_900), { net: 12_627, gst: 2_273 });
  for (let amount = 100; amount < 60_000; amount += 37) { const { net, gst } = gstIncluded(amount); assert.equal(net + gst, amount); assert.ok(Math.abs(gst - net * 0.18) <= 1); }
});

test("a paid ticket's email shows its GST; a free ticket's and a turf slot's don't", () => {
  const event = { slug: "run", title: "Run", date: "2027-01-10", startTime: "07:00 AM", endTime: "09:00 AM", venueName: "Cafe", sector: "Sector 116", communityName: "Club" } as SpotConfirmedInput["event"];
  const html = (extra: Partial<SpotConfirmedInput>) => spotConfirmedEmail({ event, name: "Asha", phone: "", amount: 14_900, paid: true, ...extra }).html;
  assert.match(html({}), /Includes 18% GST: ₹126\.27 \+ ₹22\.73<br>GSTIN 09HJKPP7351F1ZO/);
  assert.doesNotMatch(html({ free: true, paid: false, amount: 0 }), /GST/);
  assert.doesNotMatch(html({ event: { ...event, rental: { placeId: "p", start: "07:00" } } }), /GST/);
});
