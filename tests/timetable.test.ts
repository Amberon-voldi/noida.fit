import assert from "node:assert/strict";
import { test } from "node:test";
import { timetable } from "../lib/timetable";
import { repeatDates } from "../lib/repeat";
import type { Event } from "../types/event";

const event = (slug: string, extra: Partial<Event> = {}): Event => ({
  id: slug, slug, title: slug, category: "sports", communitySlug: "club", communityName: "Club", venueSlug: "ground", venueName: "Ground", sector: "Sector 1",
  date: "2027-01-04", startsAt: "2027-01-04T01:00:00.000Z", endsAt: "2027-01-04T02:00:00.000Z", startTime: "06:30 AM", endTime: "07:30 AM", price: "₹200", description: "", featured: false, attendeesCount: 0, capacity: 20, ...extra,
});

test("a venue's sessions group by day and say whether each can be booked", () => {
  const now = Date.parse("2027-01-04T01:30:00.000Z");
  const later = { startsAt: "2027-01-05T01:00:00.000Z", endsAt: "2027-01-05T02:00:00.000Z", date: "2027-01-05" };
  const days = timetable([event("started"), event("late", { lateSignup: true, attendeesCount: 15 }), event("full", { ...later, attendeesCount: 20 }), event("free", { ...later, price: "FREE", capacity: undefined })], now);
  assert.deepEqual(days.map(day => [day.date, day.sessions.map(session => session.state)]), [["2027-01-04", ["closed", "open"]], ["2027-01-05", ["full", "open"]]]);
  assert.equal(days[0].sessions[1].spotsLeft, 5);
  assert.equal(days[1].sessions[1].price, "Free");
});

test("weekly dates start on the chosen date and keep to the chosen days", () => {
  // 2027-01-04 is a Monday.
  assert.deepEqual(repeatDates("2027-01-04", [1, 3], 2), ["2027-01-04", "2027-01-06", "2027-01-11", "2027-01-13"]);
  assert.deepEqual(repeatDates("2027-01-05", [1], 1), ["2027-01-11"]);
  assert.deepEqual(repeatDates("nope", [1], 1), []);
});
