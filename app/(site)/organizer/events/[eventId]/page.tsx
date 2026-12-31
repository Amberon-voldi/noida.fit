import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getOrganizerEvents } from "@/lib/data";
import { HttpError } from "@/lib/http";
import { getOrganizerEventSummary } from "@/lib/services/organizer";
import { isGiftLinksConfigured, isGuestPassesConfigured, listGiftLinks } from "@/lib/services/gifts";
import { isAdminUser } from "@/lib/services/participation";
import { EventDashboard } from "@/components/organizer/EventDashboard";
import { listEventCoupons } from "@/lib/services/event-coupons";
import { readPageMetrics } from "@/lib/metrics";
import { DASHBOARD_TABS, type DashboardTab } from "@/components/organizer/labels";

export const metadata: Metadata = { title: "Session dashboard", description: "Guests, check-in, revenue and gift links for one NOIDA.FIT session.", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { params: Promise<{ eventId: string }>; searchParams: Promise<{ tab?: string | string[] }> };

export default async function EventDashboardPage({ params, searchParams }: Props) {
  const { eventId } = await params;
  const { tab } = await searchParams;
  const session = await auth();
  if (!session) redirect(`/login?callbackUrl=${encodeURIComponent(`/organizer/events/${eventId}`)}`);
  // Same scope as the workspace list: only events this account manages (all, for admins).
  const event = (await getOrganizerEvents(session.user.id, isAdminUser(session.user))).find(item => item.id === eventId);
  if (!event) notFound();
  const [summary, giftLinks, coupons, activity] = await Promise.all([
    getOrganizerEventSummary(session.user, event),
    isGiftLinksConfigured() ? listGiftLinks(session.user, eventId).catch(error => {
      if (error instanceof HttpError && error.code === "GIFTS_NOT_CONFIGURED") return null;
      throw error;
    }) : null,
    // Codes can't be read without the server's key; the tab then shows none rather than failing the dashboard.
    listEventCoupons(session.user, eventId).catch(error => {
      if (error instanceof HttpError && error.code === "COUPONS_NOT_CONFIGURED") return [];
      throw error;
    }),
    // Page activity is a nice-to-have: the dashboard opens without it if the read fails.
    readPageMetrics("event", eventId).catch(() => null),
  ]);
  // On the day, the desk is what an organizer opens the session for.
  // A turf slot has only its booking and the desk.
  const initialTab: DashboardTab = DASHBOARD_TABS.find(item => item === tab && (!event.rental || item === "guests" || item === "checkin")) ?? (summary.checkInWindow === "open" ? "checkin" : event.rental ? "guests" : "overview");
  return <EventDashboard summary={summary} giftLinks={giftLinks} guestPasses={isGuestPassesConfigured()} coupons={coupons} activity={activity} initialTab={initialTab} />;
}
