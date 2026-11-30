import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EventActions } from "@/components/participation/EventActions";
import { EventBookingBar } from "@/components/participation/EventBookingBar";
import { EventBookingInfo } from "@/components/participation/EventBookingInfo";
import { burstThemeFor, LaserBurst } from "@/components/participation/LaserBurst";
import { getGoingSnapshot } from "@/lib/services/going";
import { WhoIsGoing } from "@/components/social/WhoIsGoing";
import { Countdown } from "@/components/social/Countdown";
import { EventRecap } from "@/components/social/EventRecap";
import { PageBeacon } from "@/components/analytics/PageBeacon";
import { PaymentReturnNotice } from "@/components/participation/PaymentReturnNotice";
import { TicketConfirmation, type BookedTicket } from "@/components/participation/TicketConfirmation";
import { SaveButton } from "@/components/participation/SaveButton";
import { ShareButton } from "@/components/ui/ShareButton";
import { StructuredData } from "@/components/discovery/DetailPrimitives";
import { DetailHero } from "@/components/discovery/DetailHero";
import { BioIntro } from "@/components/discovery/BioIntro";
import { eventBookingClosesAt } from "@/lib/booking-window";
import { eventIsUpcoming, eventTimestamp } from "@/components/discovery/filter";
import { listingMetadata } from "@/components/discovery/metadata";
import { getActivities, getEventBySlug } from "@/lib/data";
import { CATEGORY_LABELS, formatDate, SITE_CONFIG } from "@/lib/config";
import { formatInr, PAID_TICKET_BOOKING, parseEventPrice } from "@/lib/pricing";
import { tierPriceLabel } from "@/lib/ticket-tiers";
import { seeYouLabel } from "@/lib/calendar";
import { getUserRsvp } from "@/lib/services/participation";
import { isPayuConfigured } from "@/lib/payments/payu";
import { savedPaymentPhone } from "@/lib/appwrite/auth";
import { getCurrentAppwriteUser } from "@/lib/appwrite/server";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ payment?: string | string[]; booked?: string | string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const event = await getEventBySlug((await params).slug);
  if (!event) notFound();
  return listingMetadata({ title: `${event.title} — ${formatDate(event.date)} at ${event.venueName}`, description: `${event.startTime} IST · ${event.sector} · ${event.price}. ${event.description}`, path: `/event/${event.slug}`, image: event.coverImageUrl ?? event.imageUrl, demo: event.demo });
}

export default async function EventPage({ params, searchParams }: Props) {
  const event = await getEventBySlug((await params).slug);
  const { payment, booked } = await searchParams;
  if (!event) notFound();
  const activities = await getActivities();
  const activity = activities.find((item) => item.id === event.activityId || item.slug === event.activityId) ?? activities.find((item) => item.slug === event.category);
  const upcoming = eventIsUpcoming(event);
  // Social proof and the recap; the page still renders if the guest list can't be read.
  const snapshot = event.demo ? null : await getGoingSnapshot(event).catch(() => null);
  const theme = burstThemeFor(event);
  const start = eventTimestamp(event);
  const end = eventTimestamp(event, true);
  const pricing = parseEventPrice(event.price);
  const tiers = pricing.kind === "paid" ? event.tiers ?? [] : [];
  // Demo listings never take real money, or a booking that asks for it.
  const ticketed = pricing.kind === "paid" && !event.demo;
  const payOnline = ticketed && PAID_TICKET_BOOKING === "online" && isPayuConfigured();
  // While online payment is off, a spot is booked with a WhatsApp number and the payment link is sent there.
  const payOnWhatsapp = ticketed && PAID_TICKET_BOOKING === "whatsapp";
  const outcome = typeof payment === "string" ? payment : undefined;
  // Back from PayU with a confirmed ticket, or just booked to pay on WhatsApp: celebrate it with the real details.
  const celebrate = outcome === "paid" || booked === "1";
  // The navbar already read the account this request.
  const viewer = payOnline || payOnWhatsapp || celebrate ? await getCurrentAppwriteUser() : null;
  // The number the member last gave pre-fills checkout.
  const savedPhone = payOnline || payOnWhatsapp ? savedPaymentPhone(viewer?.prefs) : undefined;
  const rsvp = celebrate && viewer ? await getUserRsvp(event.id, viewer.$id).catch(() => null) : null;
  const ticket: BookedTicket | null = rsvp?.status === "confirmed" ? {
    eventId: event.id, eventSlug: event.slug, title: event.title, date: event.date, dateLabel: formatDate(event.date), startTime: event.startTime, endTime: event.endTime,
    venueName: event.venueName, sector: event.sector, communityName: event.communityName, category: event.category, image: event.coverImageUrl ?? event.imageUrl,
    seatNumber: rsvp.seatNumber, kind: rsvp.paymentStatus === "gift" ? "gift" : rsvp.paymentStatus === "paid" ? "paid" : "reserved", priceLabel: rsvp.amount ? formatInr(rsvp.amount) : pricing.label,
    holder: rsvp.whatsapp?.name || viewer?.name || undefined, whatsapp: rsvp.whatsapp?.phone, countdown: seeYouLabel(event.date, event.startTime),
  } : null;
  const account = { savedPhone, savedName: viewer?.name || undefined, accountEmail: viewer?.email || undefined };
  const when = `${formatDate(event.date)} · ${event.startTime}`;
  // Booking closes at the organizer's closing time, else the start (the end for a session taking late sign-ups).
  const closes = eventBookingClosesAt(event);
  const signupClosesAt = Number.isFinite(closes) ? new Date(closes).toISOString() : undefined;
  const jsonLd = {
    "@context": "https://schema.org", "@type": "SportsEvent", name: event.title, description: event.description,
    startDate: Number.isFinite(start) ? new Date(start).toISOString() : undefined,
    endDate: Number.isFinite(end) ? new Date(end).toISOString() : undefined,
    eventStatus: event.status === "cancelled" ? "https://schema.org/EventCancelled" : "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: { "@type": "Place", name: event.venueName, address: { "@type": "PostalAddress", streetAddress: event.sector, addressLocality: event.sector.includes("Greater Noida") ? "Greater Noida" : "Noida", addressRegion: "Uttar Pradesh", addressCountry: "IN" } },
    organizer: { "@type": "SportsClub", name: event.communityName, url: `${SITE_CONFIG.url}/community/${event.communitySlug}` },
    url: `${SITE_CONFIG.url}/event/${event.slug}`,
    ...(pricing.kind === "paid" ? { offers: { "@type": "Offer", price: pricing.amount / 100, priceCurrency: "INR" } } : {}),
  };

  return (
    <div className={upcoming ? "pb-28 lg:pb-16" : "pb-16"}>
      {!event.demo && <StructuredData data={jsonLd} />}
      {upcoming && theme && <LaserBurst theme={theme} />}
      {!event.demo && <PageBeacon kind="event" target={event.id} />}
      <BioIntro kind="event" id={event.slug} title={event.title} date={formatDate(event.date)} time={event.startTime} host={`Hosted by ${event.communityName}`} image={event.coverImageUrl ?? event.imageUrl} category={event.category} />
      <DetailHero image={event.coverImageUrl ?? event.imageUrl} category={event.category} title={event.title} logo={event.communityCrestUrl} logoAlt={`${event.communityName} logo`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="filter-chip pointer-events-none text-velocity">{activity?.name ?? CATEGORY_LABELS[event.category]}</span>
          <span className="filter-chip pointer-events-none">{event.sector}</span>
          {event.demo && <span className="text-xs font-semibold uppercase text-text-secondary">Demo listing</span>}
          {upcoming && event.status !== "cancelled" && <Countdown startsAt={event.startsAt} endsAt={event.endsAt} />}
        </div>
        <p className="mt-3 text-sm text-text-secondary">Hosted by <Link href={`/community/${event.communitySlug}`} className="font-semibold text-velocity hover:text-velocity-glow">{event.communityName}</Link></p>
      </DetailHero>
      <div className="event-detail-layout mx-auto grid max-w-7xl gap-10 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[minmax(0,1fr)_350px] lg:px-8">
        <div className="min-w-0 space-y-8">
          {ticket ? <TicketConfirmation ticket={ticket} clearParam={booked === "1" ? "booked" : "payment"} /> : <PaymentReturnNotice outcome={outcome} />}
          {!upcoming && (event.status !== "cancelled" && !event.demo
            ? <EventRecap eventId={event.id} title={event.title} checkedIn={snapshot?.checkedIn ?? 0} going={snapshot?.going ?? 0} photos={event.recapPhotos ?? []} />
            : <p role="status" className="rounded-lg border border-border-strong bg-surface px-4 py-3 text-sm text-text-secondary">{event.status === "cancelled" ? "This gathering has been cancelled." : "This gathering has ended."}</p>)}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[["Date", formatDate(event.date)], ["Time · IST", event.openEnded ? `${event.startTime} onwards` : `${event.startTime} – ${event.endTime}`], ["Cost", tierPriceLabel(tiers, event.price)], ["Level", event.level ?? "Ask the host"]].map(([label, value]) => <div key={label} className="min-w-0 rounded-lg border border-border-subtle bg-surface p-4"><dt className="font-mono text-[10px] uppercase tracking-widest text-text-secondary">{label}</dt><dd className="mt-2 break-words text-sm font-semibold">{value}</dd></div>)}
          </dl>
          {upcoming && snapshot && event.status !== "cancelled" && <WhoIsGoing snapshot={snapshot} communityName={event.communityName} />}
          <section aria-labelledby="event-about-heading"><h2 id="event-about-heading" className="text-xl font-bold">About this gathering</h2><p className="mt-3 whitespace-pre-line leading-relaxed text-text-secondary">{event.description}</p></section>
          {event.routeOverview && <section aria-labelledby="route-heading"><h2 id="route-heading" className="text-xl font-bold">Route &amp; meeting notes</h2><p className="mt-3 leading-relaxed text-text-secondary">{event.routeOverview}</p></section>}
          {!!event.whatToBring?.length && <section aria-labelledby="bring-heading"><h2 id="bring-heading" className="text-xl font-bold">What to bring</h2><ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-text-secondary">{event.whatToBring.map((item) => <li key={item}>{item}</li>)}</ul></section>}
          {ticketed && <EventBookingInfo priceLabel={pricing.label} capacity={event.capacity} communityName={event.communityName} communitySlug={event.communitySlug} tiers={tiers} />}
        </div>
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-24 lg:self-start">
          <section aria-labelledby="event-actions-heading" className="rounded-xl border border-border-strong bg-surface p-5">
            <h2 id="event-actions-heading" className="eyebrow mb-4">{event.demo ? "Try participation" : "Your next step"}</h2>
            {upcoming ? <EventActions eventId={event.id} eventSlug={event.slug} title={event.title} date={event.date} startTime={event.startTime} endTime={event.endTime} venueName={event.venueName} communityName={event.communityName} price={event.price} when={when} payOnline={payOnline} payOnWhatsapp={payOnWhatsapp} tiers={tiers} signupClosesAt={signupClosesAt} {...account} /> : <div className="flex flex-wrap gap-2"><SaveButton itemType="event" itemId={event.id} /><ShareButton title={event.title} /></div>}
          </section>
          <section aria-labelledby="meeting-heading" className="rounded-xl border border-border-subtle bg-surface p-5">
            <h2 id="meeting-heading" className="eyebrow">Meeting point</h2><p className="mt-3 font-bold">{event.venueName}</p><p className="mt-1 text-sm text-text-secondary">{event.sector}</p>
            {!event.demo && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${event.venueName}, ${event.sector}, Noida`)}`} target="_blank" rel="noopener noreferrer" className="button-secondary mt-4 w-full">Get directions ↗</a>}
          </section>
          <Link href={`/community/${event.communitySlug}`} className="block rounded-xl border border-border-subtle bg-surface p-5 hover:border-border-strong"><p className="eyebrow">Host community</p><p className="mt-2 font-bold">{event.communityName}</p></Link>
        </aside>
      </div>
      {upcoming && <EventBookingBar eventId={event.id} title={event.title} date={event.date} startTime={event.startTime} venueName={event.venueName} price={event.price} when={when} spotsLeft={typeof event.capacity === "number" ? Math.max(0, event.capacity - event.attendeesCount) : undefined} payOnline={payOnline} payOnWhatsapp={payOnWhatsapp} tiers={tiers} signupClosesAt={signupClosesAt} {...account} />}
    </div>
  );
}
