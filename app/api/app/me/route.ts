import { getCurrentAppwriteUser } from "@/lib/appwrite/server";
import { publicDisplayPrefs, savedPaymentPhone } from "@/lib/appwrite/auth";
import { getAchievements } from "@/lib/achievements";
import { ensureProfileForUser, profileSettings, toFitnessProfile } from "@/lib/appwrite/profiles";
import { getCommunities, getEvents, getOrganizerEvents, getUpcomingEvents } from "@/lib/data";
import { organizerClubs } from "@/lib/services/organizer-events";
import { HttpError, jsonError, jsonOk } from "@/lib/http";
import { createParticipantCheckInToken, getAccountParticipation } from "@/lib/participation";
import { participantQrValue } from "@/lib/check-in-qr";
import { accountRecords } from "@/components/profile/account-data";
import { notificationsBadge } from "@/lib/community/notify";
import { feedBadge } from "@/lib/community/feed";

export const runtime = "nodejs";

/**
 * Everything the .fit app knows about the member, in one round trip: their .fit ID card and a fresh check-in
 * QR, their tickets (each with its session), what they saved and follow, their movement passport, their
 * profile settings, badges and streak, and the WhatsApp number their payment links go to. The website's /account, in one call.
 */
export async function GET() {
  try {
    const user = await getCurrentAppwriteUser();
    if (!user) throw new HttpError(401, "AUTH_REQUIRED", "Sign in to continue");
    const [stored, participation, events, upcoming, communities, managedEvents, managedClubs, pass, notifications, feed] = await Promise.all([
      ensureProfileForUser(user),
      getAccountParticipation(user.$id),
      getEvents(),
      getUpcomingEvents(),
      getCommunities(),
      getOrganizerEvents(user.$id),
      organizerClubs({ id: user.$id, labels: user.labels }),
      createParticipantCheckInToken(user.$id).catch(() => null),
      // Community additions, only while those features are switched on (lib/community/*).
      notificationsBadge(user.$id).catch(() => undefined),
      feedBadge({ id: user.$id, labels: user.labels ?? [] }).catch(() => undefined),
    ]);
    const achievements = await getAchievements(user.$id, { participation, events, upcoming, communities });
    const byId = new Map(events.map(event => [event.id, event]));
    const checkedIn = new Set(participation.checkins.map(checkin => checkin.eventId));
    // Booked (paid, due, gifted or free) or part-way through paying; never cancelled or waitlisted spots.
    const tickets = participation.rsvps.flatMap(rsvp => {
      const event = byId.get(rsvp.eventId);
      if (!event || (rsvp.status !== "confirmed" && rsvp.status !== "pending")) return [];
      return [{
        eventId: rsvp.eventId,
        status: rsvp.status,
        seatNumber: rsvp.seatNumber,
        createdAt: rsvp.createdAt,
        ...(rsvp.amount ? { amount: rsvp.amount, paymentStatus: rsvp.paymentStatus } : {}),
        ...(rsvp.whatsapp ? { whatsapp: rsvp.whatsapp } : {}),
        checkedIn: checkedIn.has(rsvp.eventId),
        event,
      }];
    }).sort((a, b) => (a.event.startsAt ?? a.event.date).localeCompare(b.event.startsAt ?? b.event.date));
    const { history } = accountRecords(participation, events, upcoming);
    return jsonOk({
      user: { name: user.name, email: user.email, emailVerified: user.emailVerification, hasPassword: Boolean(user.passwordUpdate) },
      profile: toFitnessProfile(stored, participation),
      settings: profileSettings(stored),
      display: publicDisplayPrefs(user.prefs),
      // Badges (earned and locked, with progress) and this week's streak nudge, as on the website's /account.
      badges: achievements.badges,
      nudge: achievements.nudge,
      // Organizer tools show for admins and anyone who runs a club or a session.
      canOrganize: user.labels.includes("admin") || managedEvents.length > 0 || managedClubs.length > 0,
      phone: savedPaymentPhone(user.prefs) ?? null,
      pass: pass ? { ...pass, qr: participantQrValue(pass.token) } : null,
      tickets,
      saved: participation.savedItems.map(item => ({ itemType: item.itemType, itemId: item.itemId })),
      following: participation.memberships.filter(item => item.status === "active").map(item => item.communityId),
      ...(notifications ? { notifications } : {}),
      ...(feed ? { feed } : {}),
      history: history.map(entry => ({ key: entry.key, title: entry.title, occurredAt: entry.occurredAt, status: entry.status, eventId: entry.event?.id })),
    });
  } catch (error) {
    return jsonError(error, "Your .fit ID could not be loaded. Pull to refresh.");
  }
}
