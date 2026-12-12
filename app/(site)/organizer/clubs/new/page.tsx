import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getActivities } from "@/lib/data";
import { CLUB_CATEGORIES } from "@/lib/services/organizer-clubs";
import { ClubRegistrationForm } from "@/components/organizer/ClubRegistrationForm";

export const metadata: Metadata = { title: "Register your club", robots: { index: false, follow: false } };

export default async function RegisterClubPage() {
  const session = await auth();
  if (!session) redirect(`/login?callbackUrl=${encodeURIComponent("/organizer/clubs/new")}`);
  // Only activities that are live can be chosen: a club is filed under one when it is published.
  const activities = (await getActivities())
    .filter(activity => (CLUB_CATEGORIES as readonly string[]).includes(activity.slug))
    .map(activity => ({ slug: activity.slug, name: activity.name, emoji: activity.emoji }));
  return <ClubRegistrationForm activities={activities} />;
}
