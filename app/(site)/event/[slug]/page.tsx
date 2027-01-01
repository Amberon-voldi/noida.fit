import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { TOURNAMENT_ID, TOURNAMENT_PATH } from "@/lib/tournament/winter-rally";
import { EventActions } from "@/components/participation/EventActions";
import { EventBookingBar } from "@/components/participation/EventBookingBar";
import { EventBookingInfo } from "@/components/participation/EventBookingInfo";
import { LaserBurst } from "@/components/participation/LaserBurst";
import { burstThemeFor, pageThemeFor } from "@/lib/burst-theme";
import { MapPin } from "lucide-react";
import { EventFacts } from "@/components/discovery/EventFacts";
import { DoomAtmosphere, DoomVersus } from "@/components/discovery/Doomverse";
import { DoomIntro } from "@/components/discovery/DoomIntro";
import { DoomsdayClock } from "@/components/discovery/DoomsdayClock";
import "./event-page.css";
import { Suspense, type CSSProperties } from "react";
import { RecapSection } from "@/components/social/GoingSection";
import { Countdown } from "@/components/social/Countdown";
import { PageBeacon } from "@/components/analytics/PageBeacon";
import { PaymentReturnNotice } from "@/components/participation/PaymentReturnNotice";
import { TicketConfirmation, type BookedTicket } from "@/components/participation/TicketConfirmation";
import { SaveButton } from "@/components/participation/SaveButton";
import { ShareButton } from "@/components/ui/ShareButton";
import { StructuredData } from "@/components/discovery/DetailPrimitives";
import { TurfBookingPage } from "@/components/turf/TurfBookingPage";
import { DetailHero } from "@/components/discovery/DetailHero";
import { ReceiptIntro } from "@/components/discovery/ReceiptIntro";
import { receiptFor } from "@/lib/receipt-intro";
import { BioIntro } from "@/components/discovery/BioIntro";
import { eventBookingClosesAt } from "@/lib/booking-window";
import { eventIsUpcoming, eventTimestamp } from "@/components/discovery/filter";
import { listingMetadata } from "@/components/discovery/metadata";
import { getActivities, getEventBySlug } from "@/lib/data";
import { heroAspectRatio } from "@/lib/hero-ratio";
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
  if (event.rental) return { title: `Turf booking at ${event.venueName}`, robots: { index: false } };
  return listingMetadata({ title: `${event.title} — ${formatDate(event.date)} at ${event.venueName}`, description: `${event.startTime} IST · ${event.sector} · ${event.price}. ${event.description}`, path: `/event/${event.slug}`, image: event.coverImageUrl ?? event.imageUrl, demo: event.demo });
}

export default async function EventPage({ params, searchParams }: Props) {
  const event = await getEventBySlug((await params).slug);
  const { payment, booked } = await searchParams;
  if (!event) notFound();
  // The tournament has its own page, where categories are chosen.
  if (event.id === TOURNAMENT_ID) redirect(TOURNAMENT_PATH);
  if (event.rental) return <TurfBookingPage event={event} outcome={typeof payment === "string" ? payment : undefined} />;
  const pageTheme = pageThemeFor(event);
  const doom = pageTheme === "doom";
  const receipt = receiptFor(event.slug);
  // The banner is shown whole at its own shape (a poster stays a poster); Doomverse keeps its themed crop.
  const [activities, heroRatio] = await Promise.all([getActivities(), doom ? null : heroAspectRatio(event.coverImageUrl ?? event.imageUrl)]);
  const activity = activities.find((item) => item.id === event.activityId || item.slug === event.activityId) ?? activities.find((item) => item.slug === event.category);
  const upcoming = eventIsUpcoming(event);
  const theme = burstThemeFor(event);
  // Section names: the Doomverse page speaks in missions.
  const label = doom
    ? { about: "Mission briefing", route: "Battle route", bring: "Your loadout", next: "Choose your side", meeting: "Rendezvous point", host: "Commanded by" }
    : { about: "About this gathering", route: "Route & meeting notes", bring: "What to bring", next: event.demo ? "Try participation" : "Your next step", meeting: "Meeting point", host: "Host community" };
  const start = eventTimestamp(event);
  const end = eventTimestamp(event, true);
  const pricing = parseEventPrice(event.price);
  const tiers = pricing.kind === "paid" ? event.tiers ?? [] : [];
  // A Doomverse team's ticket: its cheapest ticket type named for the team ("Team Doom · General").
  const teamTier = (name: RegExp) => tiers.filter(tier => name.test(tier.name)).sort((a, b) => a.price - b.price)[0]?.id;
  const teamTiers = { avengers: teamTier(/avenger/i), doom: teamTier(/doom/i) };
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
    seatNumber: rsvp.seatNumber, kind: rsvp.paymentStatus === "gift" ? "gift" : rsvp.paymentStatus === "paid" ? (rsvp.amount === 0 ? "free" : "paid") : "reserved", priceLabel: rsvp.amount ? formatInr(rsvp.amount) : pricing.label,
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
    <div className={`event-page ${upcoming ? "pb-28 lg:pb-16" : "pb-16"}${heroRatio ? " hero-fit" : ""}`} data-event-theme={pageTheme ?? undefined} style={heroRatio ? { "--hero-ratio": heroRatio } as CSSProperties : undefined}>
      {doom && <DoomAtmosphere />}
      {!event.demo && <StructuredData data={jsonLd} />}
      {upcoming && theme && <LaserBurst theme={theme} />}
      {!event.demo && <PageBeacon kind="event" target={event.id} />}
      {doom ? <DoomIntro id={event.slug} date={formatDate(event.date)} venue={event.venueName} /> : receipt && event.coverImageUrl ? <ReceiptIntro id={event.slug} art={receipt} flyer={event.coverImageUrl} /> : <BioIntro kind="event" id={event.slug} title={event.title} date={formatDate(event.date)} time={event.startTime} host={`Hosted by ${event.communityName}`} image={event.coverImageUrl ?? event.imageUrl} category={event.category} fit={Boolean(heroRatio)} />}
      <DetailHero fit={Boolean(heroRatio)} image={event.coverImageUrl ?? event.imageUrl} category={event.category} title={event.title} logo={event.communityCrestUrl} logoAlt={`${event.communityName} logo`}>
        <div className="event-meta">
          <span className="event-meta-item event-meta-activity">{activity?.name ?? CATEGORY_LABELS[event.category]}</span>
          <span className="event-meta-item"><MapPin aria-hidden="true" />{event.sector}</span>
          {event.demo && <span className="event-meta-item uppercase">Demo listing</span>}
          {upcoming && event.status !== "cancelled" && !doom && <Countdown startsAt={event.startsAt} endsAt={event.endsAt} />}
        </div>
        {doom && upcoming && event.status !== "cancelled" && <DoomsdayClock startsAt={event.startsAt} endsAt={event.endsAt} />}
        <p className="event-host">Hosted by <Link href={`/community/${event.communitySlug}`} className="font-semibold text-velocity hover:text-velocity-glow">{event.communityName}</Link></p>
      </DetailHero>
      <div className="event-detail-layout mx-auto grid max-w-7xl gap-10 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[minmax(0,1fr)_350px] lg:px-8">
        <div className="min-w-0 space-y-8">
          {ticket ? <TicketConfirmation ticket={ticket} clearParam={booked === "1" ? "booked" : "payment"} /> : <PaymentReturnNotice outcome={outcome} />}
          {!upcoming && (event.status !== "cancelled" && !event.demo
            ? <Suspense fallback={null}><RecapSection event={event} /></Suspense>
            : <p role="status" className="rounded-lg border border-border-strong bg-surface px-4 py-3 text-sm text-text-secondary">{event.status === "cancelled" ? "This gathering has been cancelled." : "This gathering has ended."}</p>)}
          <EventFacts date={formatDate(event.date)} time={event.openEnded ? `${event.startTime} onwards` : `${event.startTime} – ${event.endTime}`} cost={tierPriceLabel(tiers, event.price)} level={event.level ?? "Ask the host"} />
          {doom && <DoomVersus capacity={event.capacity} teams={upcoming && !event.demo && event.status !== "cancelled" ? teamTiers : undefined} />}
          <section aria-labelledby="event-about-heading"><h2 id="event-about-heading" className="text-xl font-bold">{label.about}</h2><p className="mt-3 whitespace-pre-line leading-relaxed text-text-secondary">{event.description}</p></section>
          {event.routeOverview && <section aria-labelledby="route-heading"><h2 id="route-heading" className="text-xl font-bold">{label.route}</h2><p className="mt-3 leading-relaxed text-text-secondary">{event.routeOverview}</p></section>}
          {!!event.whatToBring?.length && <section aria-labelledby="bring-heading"><h2 id="bring-heading" className="text-xl font-bold">{label.bring}</h2><ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-text-secondary">{event.whatToBring.map((item) => <li key={item}>{item}</li>)}</ul></section>}
          {ticketed && <EventBookingInfo priceLabel={pricing.label} capacity={event.capacity} communityName={event.communityName} communitySlug={event.communitySlug} tiers={tiers} />}
        </div>
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-24 lg:self-start">
          <section aria-labelledby="event-actions-heading" className="rounded-xl border border-border-strong bg-surface p-5">
            <h2 id="event-actions-heading" className="eyebrow mb-4">{label.next}</h2>
            {upcoming ? <EventActions eventId={event.id} eventSlug={event.slug} title={event.title} date={event.date} startTime={event.startTime} endTime={event.endTime} venueName={event.venueName} communityName={event.communityName} price={event.price} when={when} payOnline={payOnline} payOnWhatsapp={payOnWhatsapp} tiers={tiers} signupClosesAt={signupClosesAt} {...account} /> : <div className="flex flex-wrap gap-2"><SaveButton itemType="event" itemId={event.id} /><ShareButton title={event.title} /></div>}
          </section>
          <section aria-labelledby="meeting-heading" className="rounded-xl border border-border-subtle bg-surface p-5">
            <h2 id="meeting-heading" className="eyebrow">{label.meeting}</h2><p className="mt-3 font-bold">{event.venueName}</p><p className="mt-1 text-sm text-text-secondary">{event.sector}</p>
            {!event.demo && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${event.venueName}, ${event.sector}, Noida`)}`} target="_blank" rel="noopener noreferrer" className="button-secondary mt-4 w-full">Get directions ↗</a>}
          </section>
          <Link href={`/community/${event.communitySlug}`} className="block rounded-xl border border-border-subtle bg-surface p-5 hover:border-border-strong"><p className="eyebrow">{label.host}</p><p className="mt-2 font-bold">{event.communityName}</p></Link>
        </aside>
      </div>
      {upcoming && <EventBookingBar eventId={event.id} title={event.title} date={event.date} startTime={event.startTime} venueName={event.venueName} price={event.price} when={when} spotsLeft={typeof event.capacity === "number" ? Math.max(0, event.capacity - event.attendeesCount) : undefined} payOnline={payOnline} payOnWhatsapp={payOnWhatsapp} tiers={tiers} signupClosesAt={signupClosesAt} {...account} />}
    </div>
  );
}
