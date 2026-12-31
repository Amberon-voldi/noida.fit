import "server-only";

import { randomBytes } from "node:crypto";
import { z } from "@/lib/zod";
import { ID } from "node-appwrite";
import { communitySlugTaken, createScopedCommunity } from "@/lib/admin/content";
import { getActivities, getClubsInReview, getPlaces } from "@/lib/data";
import { HttpError } from "@/lib/http";
import type { AuthUser } from "@/lib/auth";

type Actor = Pick<AuthUser, "id">;

/** How many clubs one account can have waiting for review at once. */
export const MAX_CLUBS_IN_REVIEW = 3;

export const CLUB_CATEGORIES = ["running", "cycling", "strength", "sports", "wellness", "outdoor"] as const;
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

const text = (max: number, min = 0) => z.string().trim().min(min).max(max);
/** An optional link: "" or omitted means none. HTTPS only; the content schema checks the rest. */
const link = z.union([z.literal(""), z.string().trim().max(2000).url("Use a full link starting with https://").refine(value => value.startsWith("https://"), "Use a link starting with https://")]).optional();

/** What an organizer fills in to register a club. Verified, featured, captains and images stay with the team. */
export const clubRegistrationSchema = z.object({
  name: text(128, 2),
  category: z.enum(CLUB_CATEGORIES),
  tagline: text(250).optional(),
  description: text(12000, 20),
  baseLocation: text(100, 2),
  meetingDays: z.array(z.enum(WEEKDAYS)).max(7).optional(),
  instagram: link,
  whatsapp: link,
  website: link,
}).strict();

function slugify(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "") || "club";
}

/**
 * Registers a club run by this account. It is saved as a draft with the account as its organizer: the organizer can
 * draft sessions for it straight away, and nothing about it is public until the team publishes it.
 */
export async function registerClub(user: Actor, value: unknown): Promise<{ id: string; slug: string }> {
  let input: z.infer<typeof clubRegistrationSchema>;
  try { input = clubRegistrationSchema.parse(value); } catch (error) {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      throw new HttpError(400, "INVALID_CLUB", `${issue?.path.join(".") || "Club"}: ${issue?.message ?? "invalid value"}`);
    }
    throw error;
  }
  const [inReview, activities] = await Promise.all([getClubsInReview(user.id), getActivities()]);
  if (inReview.length >= MAX_CLUBS_IN_REVIEW) throw new HttpError(429, "TOO_MANY_CLUBS_IN_REVIEW", `You already have ${inReview.length} clubs waiting for review. We’ll get to them soon.`);
  const activity = activities.find(item => item.slug === input.category);
  if (!activity) throw new HttpError(400, "INVALID_CLUB", "That activity isn’t available yet. Pick another one.");
  let slug = slugify(input.name);
  // Nor a place's slug: a venue hosting its own event uses that as its host, and a club with it would run the event.
  if (await communitySlugTaken(slug) || (await getPlaces()).some(place => place.slug === slug)) slug = `${slug}-${randomBytes(2).toString("hex")}`;
  const socialLinks = Object.fromEntries((["instagram", "whatsapp", "website"] as const).filter(key => input[key]).map(key => [key, input[key]]));
  try {
    const saved = await createScopedCommunity({
      id: ID.unique(), slug, status: "draft", demo: false,
      name: input.name, category: input.category, activityId: activity.id,
      tagline: input.tagline ?? "", description: input.description, baseLocation: input.baseLocation,
      membersCount: 0, verified: false, featured: false,
      meetingDays: [...new Set(input.meetingDays ?? [])], captains: [], socialLinks,
      organizerUserIds: [user.id],
    });
    return { id: saved.id, slug: String(saved.record.slug) };
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      throw new HttpError(400, "INVALID_CLUB", `${issue?.path.join(".") || "Club"}: ${issue?.message ?? "invalid value"}`);
    }
    throw error;
  }
}
