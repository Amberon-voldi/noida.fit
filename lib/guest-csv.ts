import type { OrganizerAttendee, OrganizerRegistration } from "@/types/organizer";
import { formatInr } from "@/lib/pricing";

/** What kind of spot a guest holds, in the organizer's words. `codes` names the event's discount codes by ID. */
export function guestTicketLabel(attendee: OrganizerAttendee, codes?: ReadonlyMap<string, string>): string {
  if (attendee.gift) return `${attendee.gift.label ? `Gift (${attendee.gift.label})` : "Gift"}${attendee.guest ? ", guest pass" : ""}`;
  const code = attendee.code ? codes?.get(attendee.code.couponId) : undefined;
  if (attendee.code?.free) return code ? `Free with code ${code}` : "Free with code";
  if (attendee.ticket) return `${attendee.ticket.tier ? `${attendee.ticket.tier} · ` : ""}${formatInr(attendee.ticket.amount)} ${attendee.ticket.paid ? "paid" : "due"}${attendee.code ? ` · code${code ? ` ${code}` : ""}` : ""}`;
  if (attendee.registration) return "Covered by partner’s entry";
  return "Free";
}

/** One CSV cell. Names are typed by members, so a leading = + - @ (or tab/CR) is neutralised: spreadsheets would run it as a formula. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const csvLine = (values: string[]): string => `${values.map(cell).join(",")}\r\n`;

/** One entry in words: "50+ Women's Doubles with Meera S". */
export const entryLabel = (entry: OrganizerRegistration["entries"][number]) => `${entry.category}${entry.partner ? ` with ${entry.partner}` : ""}`;
function registrationCells({ registration }: OrganizerAttendee): string[] {
  if (!registration) return ["", "", "", "", "", ""];
  const plates = (kind: "bbqVeg" | "bbqNonVeg") => String(registration.entries.reduce((sum, entry) => sum + (entry[kind] ?? 0), 0));
  return [registration.phone, registration.dupr === null ? "No rating" : String(registration.dupr), registration.checkRating ? "Yes" : "", registration.entries.map(entryLabel).join("; "), plates("bbqVeg"), plates("bbqNonVeg")];
}

/** The guest list as CSV: names, spots, tickets and check-in times, plus tournament players' entries and numbers. No account IDs. */
export function guestListCsv(attendees: OrganizerAttendee[], timeZone = "Asia/Kolkata", codes?: ReadonlyMap<string, string>): string {
  const time = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone });
  const tournament = attendees.some(attendee => attendee.registration);
  const rows = [["Name", "Spot", "Ticket", "Checked in", ...(tournament ? ["Mobile", "DUPR (self-declared)", "Check rating", "Categories", "BBQ veg", "BBQ non-veg"] : [])], ...attendees.map(attendee => [
    attendee.displayName,
    attendee.seatNumber === undefined ? "" : String(attendee.seatNumber),
    guestTicketLabel(attendee, codes),
    attendee.checkInStatus === "checked_in" ? (attendee.checkedInAt ? time.format(new Date(attendee.checkedInAt)) : "Yes") : "",
    ...(tournament ? registrationCells(attendee) : []),
  ])];
  return `${rows.map(row => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
