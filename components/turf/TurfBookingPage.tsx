import Link from "next/link";
import { redirect } from "next/navigation";
import { Check } from "lucide-react";
import { getCurrentAppwriteUser } from "@/lib/appwrite/server";
import { googleCalendarUrl } from "@/lib/calendar";
import { formatDate } from "@/lib/config";
import { getPlaceBySlug } from "@/lib/data";
import { formatInr } from "@/lib/pricing";
import { getCheckInTime, getUserRsvp, type RSVP } from "@/lib/services/participation";
import { turfTime } from "@/lib/turf";
import type { Event } from "@/types/event";

const clock = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/** A member's own turf booking. Anyone without one is sent to the venue's slots. */
export async function TurfBookingPage({ event, outcome }: { event: Event; outcome?: string }) {
  const viewer = await getCurrentAppwriteUser();
  if (!viewer) redirect(`/login?callbackUrl=${encodeURIComponent(`/event/${event.slug}`)}`);
  const [rsvp, place, checkedInAt] = await Promise.all([getUserRsvp(event.id, viewer.$id), getPlaceBySlug(event.venueSlug), getCheckInTime(event.id, viewer.$id)]);
  const venuePath = `/place/${encodeURIComponent(event.venueSlug)}`;
  if (rsvp?.status !== "confirmed") {
    redirect(`${venuePath}?slot=${encodeURIComponent(`${event.date}T${event.rental?.start}`)}${outcome ? `&payment=${encodeURIComponent(outcome)}` : ""}#turf`);
  }
  return <TurfReceipt event={event} rsvp={rsvp} address={place?.address} name={viewer.name} checkedInAt={checkedInAt} />;
}

export function TurfReceipt({ event, rsvp, address, name, checkedInAt }: { event: Event; rsvp: Pick<RSVP, "amount" | "paymentStatus">; address?: string; name?: string; checkedInAt?: string }) {
  const venuePath = `/place/${encodeURIComponent(event.venueSlug)}`;
  // Rendered per request, so "now" is the visitor's.
  // eslint-disable-next-line react-hooks/purity
  const over = Date.parse(event.endsAt ?? "") < Date.now();
  const cost = rsvp.amount ? `${formatInr(rsvp.amount)} ${rsvp.paymentStatus === "paid" ? "paid" : "due"}` : "Nothing to pay";
  const rows = [["Time", turfTime(event.startTime, event.endTime)], ["Where", [event.venueName, address || event.sector].filter(Boolean).join(", ")], ["Payment", cost], ["Booked by", name], ["Check-in", checkedInAt ? `Checked in at ${clock.format(new Date(checkedInAt))}` : ""]].filter(([, value]) => value);
  return <div className="mx-auto max-w-lg px-4 pb-28 pt-10 sm:pt-14">
    <span className="grid size-12 place-items-center rounded-full bg-velocity text-black" aria-hidden="true"><Check strokeWidth={3} /></span>
    <h1 className="mt-4 text-3xl font-bold">{checkedInAt ? "Checked in" : over ? "Your turf booking" : "Turf booked"}</h1>
    <section aria-label="Booking details" className="mt-6 rounded-xl border border-border-strong bg-surface p-5">
      <p className="text-xl font-bold text-white">{formatDate(event.date)}</p>
      <dl className="mt-4 space-y-3 text-sm">{rows.map(([label, value]) => <div key={label} className="flex gap-4"><dt className="w-20 shrink-0 text-text-secondary">{label}</dt><dd className="min-w-0 font-semibold text-white">{value}</dd></div>)}</dl>
    </section>
    {!over && <>
      {!checkedInAt && <p className="mt-4 text-sm text-text-secondary">This covers your whole group. Show your check-in QR when you arrive.</p>}
      <div className="mt-6 grid gap-2">
        {!checkedInAt && <Link href="/check-in" className="button-primary w-full">Show my check-in QR</Link>}
        <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${event.venueName}, ${address || event.sector}`)}`} target="_blank" rel="noopener noreferrer" className="button-secondary w-full">Get directions ↗</a>
        <a href={googleCalendarUrl({ eventId: event.id, eventSlug: event.slug, title: `Turf at ${event.venueName}`, date: event.date, startTime: event.startTime, endTime: event.endTime, venueName: event.venueName })} target="_blank" rel="noopener noreferrer" className="button-secondary w-full">Add to calendar</a>
      </div>
    </>}
    <p className="mt-6 text-sm"><Link href={`${venuePath}#turf`} className="font-semibold text-velocity">Book another slot</Link></p>
  </div>;
}
