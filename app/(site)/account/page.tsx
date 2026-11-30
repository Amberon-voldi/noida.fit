import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentAppwriteUser } from "@/lib/appwrite/server";
import { publicDisplayPrefs, savedPaymentPhone } from "@/lib/appwrite/auth";
import { getAchievements } from "@/lib/achievements";
import { ensureProfileForUser, profileSettings, toFitnessProfile } from "@/lib/appwrite/profiles";
import { getAccountParticipation } from "@/lib/participation";
import { getCommunities, getEvents, getOrganizerEvents, getPlaces, getUpcomingEvents } from "@/lib/data";
import { organizerClubs } from "@/lib/services/organizer-events";
import { AccountWorkspace } from "@/components/profile/AccountWorkspace";

export const metadata: Metadata = {
  title: "My account — NOIDA.FIT",
  robots: { index: false, follow: false },
};

export default async function AccountPage() {
  const user = await getCurrentAppwriteUser();
  if (!user) redirect("/login?callbackUrl=/account");

  const [stored, participation, events, upcomingEvents, communities, places, managedEvents, managedClubs] = await Promise.all([
    ensureProfileForUser(user), getAccountParticipation(user.$id), getEvents(), getUpcomingEvents(), getCommunities(), getPlaces(), getOrganizerEvents(user.$id),
    organizerClubs({ id: user.$id, labels: user.labels }),
  ]);
  const achievements = await getAchievements(user.$id, { participation, events, upcoming: upcomingEvents, communities });
  return <AccountWorkspace
    profile={toFitnessProfile(stored, participation)}
    settings={profileSettings(stored)}
    display={publicDisplayPrefs(user.prefs)}
    achievements={achievements}
    email={user.email}
    phone={savedPaymentPhone(user.prefs)}
    hasPassword={Boolean(user.passwordUpdate)}
    canOrganize={user.labels.includes("admin") || managedEvents.length > 0 || managedClubs.length > 0}
    participation={participation}
    events={events}
    upcomingEvents={upcomingEvents}
    communities={communities}
    places={places}
  />;
}
