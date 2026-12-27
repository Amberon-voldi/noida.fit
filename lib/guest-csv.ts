import type { OrganizerAttendee } from "@/types/organizer";
import { formatInr } from "@/lib/pricing";

/** What kind of spot a guest holds, in the organizer's words. `codes` names the event's discount codes by ID. */
export function guestTicketLabel(attendee: OrganizerAttendee, codes?: ReadonlyMap<string, string>): string {
  if (attendee.gift) return `${attendee.gift.label ? `Gift (${attendee.gift.label})` : "Gift"}${attendee.guest ? ", guest pass" : ""}`;
  const code = attendee.code ? codes?.get(attendee.code.couponId) : undefined;
  if (attendee.code?.free) return code ? `Free with code ${code}` : "Free with code";
  if (attendee.ticket) return `${attendee.ticket.tier ? `${attendee.ticket.tier} · ` : ""}${formatInr(attendee.ticket.amount)} ${attendee.ticket.paid ? "paid" : "due"}${attendee.code ? ` · code${code ? ` ${code}` : ""}` : ""}`;
  return "Free";
}

/** One CSV cell. Names are typed by members, so a leading = + - @ (or tab/CR) is neutralised: spreadsheets would run it as a formula. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const csvLine = (values: string[]): string => `${values.map(cell).join(",")}\r\n`;

/** The guest list as CSV: names, spots, tickets and check-in times only. No contact details or account IDs. */
export function guestListCsv(attendees: OrganizerAttendee[], timeZone = "Asia/Kolkata", codes?: ReadonlyMap<string, string>): string {
  const time = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone });
  const rows = [["Name", "Spot", "Ticket", "Checked in"], ...attendees.map(attendee => [
    attendee.displayName,
    attendee.seatNumber === undefined ? "" : String(attendee.seatNumber),
    guestTicketLabel(attendee, codes),
    attendee.checkInStatus === "checked_in" ? (attendee.checkedInAt ? time.format(new Date(attendee.checkedInAt)) : "Yes") : "",
  ])];
  return `${rows.map(row => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
