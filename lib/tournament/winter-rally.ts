import { z } from "@/lib/zod";

/**
 * Winter Rally 2.0 at Rally & Roast: categories, eligibility and prices. Safe for client and server; the
 * server recomputes everything with these same functions, so what the page shows is what is charged.
 */
export const TOURNAMENT_ID = "winter-rally-2";
export const TOURNAMENT_PATH = "/winter-rally";
export const TOURNAMENT = {
  name: "Winter Rally 2.0",
  subtitle: "Rally & Roast Smashdown Open",
  venue: "Rally & Roast",
  sector: "Sector 141, Noida",
  placePath: "/place/rally-roast-sector-141",
  days: { 1: "2027-01-09", 2: "2027-01-10" },
  /** Online registration stops here. */
  closesAt: "2027-01-08T18:00:00+05:30",
  /** Photo IDs are deleted by the scheduled job after this. */
  idsDeletedAfter: "2027-01-17T23:59:59+05:30",
  phones: ["9625002871", "8447343567"],
} as const;

/**
 * Entry fee per entry (one player in singles, one team in doubles), in paise. Setting either to null closes
 * registration. Unlimited BBQ is included for every player.
 */
export interface EntryFees { singles: number | null; doubles: number | null }
/** Per person, per event: a doubles team pays for both players. */
export const PER_PERSON_FEE = 1_200_00;
export const ENTRY_FEES: EntryFees = { singles: PER_PERSON_FEE, doubles: 2 * PER_PERSON_FEE };
/** Percent off the whole entry fee by how many events one registration enters; five or more get the last. */
export const MULTI_EVENT_DISCOUNT = [0, 0, 10, 15, 20, 25] as const;
export type DiscountPercent = (typeof MULTI_EVENT_DISCOUNT)[number];
/** Early bird: an extra 10% off, after the multi-event discount, until this many registrations are paid. */
export const EARLY_BIRD = { percent: 10, places: 20 } as const;
export const discountFor = (events: number): DiscountPercent => MULTI_EVENT_DISCOUNT[Math.min(Math.max(events, 0), MULTI_EVENT_DISCOUNT.length - 1)];
export type Bbq = "veg" | "non-veg";

export type Gender = "male" | "female" | "other";
export interface Category {
  id: string;
  day: 1 | 2;
  group: string;
  name: string;
  format: "singles" | "doubles";
  rule: string;
  gender?: "male" | "female";
  /** Every player is at least this old on the day. */
  minAge?: number;
  /** The pair's ages add up to at least this. */
  minCombinedAge?: number;
  /** At least one player is 10 to 16 on the day. */
  junior?: boolean;
  /** Which DUPR limit applies (doubles rating). "intermediate": the junior's partner is under 4.2. */
  rating?: "beginner-intermediate" | "intermediate-advanced" | "beginners" | "intermediate";
}

type Kind = "ms" | "ws" | "md" | "wd" | "xd";
const KIND_NAME: Record<Kind, string> = { ms: "Men’s Singles", ws: "Women’s Singles", md: "Men’s Doubles", wd: "Women’s Doubles", xd: "Mixed Doubles" };
const KIND_GENDER: Partial<Record<Kind, "male" | "female">> = { ms: "male", md: "male", ws: "female", wd: "female" };

/** Saturday's open age groups. Mixed Doubles has no gender rule: any two players. */
function ageGroup(age: 40 | 50 | 55 | 60, kinds: Kind[]): Category[] {
  return kinds.map(kind => {
    const singles = kind === "ms" || kind === "ws";
    return {
      // Singles: the player's own age. Doubles: the pair's ages added together.
      id: `${age}-${kind}`, day: 1, group: `${age}+`, name: KIND_NAME[kind], format: singles ? "singles" : "doubles",
      ...(singles ? { minAge: age } : { minCombinedAge: age }),
      rule: singles ? `${age} or older` : kind === "xd" ? `Ages add up to ${age} or more, any gender` : `Ages add up to ${age} or more`,
      ...(KIND_GENDER[kind] ? { gender: KIND_GENDER[kind] } : {}),
    };
  });
}
const splitAge = (kind: "md" | "wd" | "xd"): Category => ({
  id: `100-${kind}`, day: 1, group: "100+ split age", name: KIND_NAME[kind], format: "doubles", minCombinedAge: 100,
  rule: kind === "xd" ? "Ages add up to 100 or more, any gender" : "Ages add up to 100 or more", ...(KIND_GENDER[kind] ? { gender: KIND_GENDER[kind] } : {}),
});

export const CATEGORIES: readonly Category[] = [
  ...ageGroup(40, ["ms", "ws", "xd"]),
  ...ageGroup(50, ["ms", "ws", "md", "wd", "xd"]),
  ...ageGroup(55, ["ms", "ws", "md", "wd", "xd"]),
  ...ageGroup(60, ["ms", "ws", "md", "wd", "xd"]),
  splitAge("md"), splitAge("wd"), splitAge("xd"),
  { id: "open-bi", day: 2, group: "Gender Neutral Doubles", name: "Beginner + Intermediate", format: "doubles", rating: "beginner-intermediate", rule: "Beginner under 3.2, Intermediate under 4.2" },
  { id: "open-ia", day: 2, group: "Gender Neutral Doubles", name: "Intermediate + Advanced", format: "doubles", rating: "intermediate-advanced", rule: "Intermediate under 4.2, Advanced under 4.5" },
  { id: "open-b", day: 2, group: "Gender Neutral Doubles", name: "Beginners", format: "doubles", rating: "beginners", rule: "Average rating 3.6 or lower" },
  { id: "junior", day: 2, group: "New category", name: "Boys/Girls Doubles Pair", format: "doubles", junior: true, rating: "intermediate", rule: "Ages 10–16, with an Intermediate player (DUPR under 4.2)" },
];
export const categoryById = (id: string) => CATEGORIES.find(category => category.id === id);

/** A real calendar date (YYYY-MM-DD) in the past century. */
const birthDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= "1920-01-01" && value < TOURNAMENT.days[1];
}, "Enter a valid date of birth");
const personName = z.string().trim().min(2).max(60).regex(/^[^\u0000-\u001f\u007f<>]+$/);
const phone = z.string().trim().min(10).max(20);
export const playerSchema = z.object({
  name: personName, phone, dob: birthDate, gender: z.enum(["male", "female", "other"]),
  /** The DUPR doubles rating the player gives; null when they have none. The venue checks it. */
  rating: z.number().min(1).max(8).nullable(),
  /** Unlimited BBQ comes with every entry: the player says once which. */
  bbq: z.enum(["veg", "non-veg"]),
}).strict();
export type Player = z.infer<typeof playerSchema>;
export const registrationSchema = z.object({
  lead: playerSchema,
  entries: z.array(z.object({ category: z.string().max(20), partner: playerSchema.optional() }).strict()).min(1).max(CATEGORIES.length),
  guardian: z.object({ name: personName, phone }).strict().optional(),
  /** What the page read off the ID photo, for the admins: a guide, never trusted for eligibility. */
  idRead: z.object({ dob: birthDate.optional(), year: z.number().int().min(1920).max(2020) }).strict().optional(),
  /** The same for each partner's ID photo, in the order of partnersOf(entries); null where nothing was read. */
  partnerIdReads: z.array(z.object({ dob: birthDate.optional(), year: z.number().int().min(1920).max(2020) }).strict().nullable()).max(CATEGORIES.length).optional(),
  /** A discount code the member applied. */
  coupon: z.string().trim().max(40).optional(),
  /** The total the page showed, in paise: a different server total is refused, never silently charged. 0 only when a code covers it all. */
  amount: z.number().int().nonnegative(),
  consent: z.literal(true),
}).strict();
export type RegistrationInput = z.infer<typeof registrationSchema>;
export type RegistrationEntry = RegistrationInput["entries"][number];

/** Whole years on a date; both YYYY-MM-DD. */
export function ageOn(dob: string, day: string): number {
  return Number(day.slice(0, 4)) - Number(dob.slice(0, 4)) - (day.slice(5) < dob.slice(5) ? 1 : 0);
}

/** Why these players can't enter this category, or null when they can. */
export function entryProblem(category: Category, lead: Player, partner?: Player): string | null {
  if (category.format === "singles" && partner) return "Singles entries have no partner";
  if (category.format === "doubles" && !partner) return "Add your partner’s details";
  const players = partner ? [lead, partner] : [lead];
  if (partner && partner.name.trim().toLowerCase() === lead.name.trim().toLowerCase() && partner.dob === lead.dob) return "Your partner must be someone else";
  if (category.gender && players.some(player => player.gender !== category.gender)) return `${category.name} is for ${category.gender === "male" ? "men" : "women"} only`;
  const ages = players.map(player => ageOn(player.dob, TOURNAMENT.days[category.day]));
  if (category.minAge && ages.some(age => age < category.minAge!)) return `${players.length > 1 ? "Both players" : "You"} must be ${category.minAge} or older on the day`;
  if (category.minCombinedAge && ages.reduce((sum, age) => sum + age, 0) < category.minCombinedAge) return `Your ages must add up to ${category.minCombinedAge} or more on the day`;
  if (category.junior && !ages.some(age => age >= 10 && age <= 16)) return "One player must be 10 to 16 years old on the day";
  if (category.rating) {
    const known = players.map(player => player.rating).filter((rating): rating is number => rating !== null).sort((a, b) => a - b);
    const both = known.length === 2;
    if (category.rating === "beginner-intermediate") {
      if (known.some(rating => rating >= 4.2)) return "Both ratings must be under 4.2";
      if (both && known[0] >= 3.2) return "One player must be rated under 3.2";
    }
    if (category.rating === "intermediate-advanced") {
      if (known.some(rating => rating >= 4.5)) return "Both ratings must be under 4.5";
      if (both && known[0] >= 4.2) return "One player must be rated under 4.2";
    }
    if (category.rating === "intermediate") {
      // The junior's partner is the Intermediate player; two juniors need one of them under 4.2.
      const others = players.filter(player => !isJunior(player.dob, category));
      const checked = (others.length ? others : players).map(player => player.rating).filter((rating): rating is number => rating !== null);
      if (checked.length && checked.every(rating => rating >= 4.2)) return "The Intermediate player must be rated under 4.2";
    }
    // With one rating missing, the other must still leave room for a partner on the lowest rating, 1.0.
    if (category.rating === "beginners" && known.length && known[known.length - 1] + (both ? known[0] : 1) > 7.2 + 1e-9) return "Your average rating must be 3.6 or lower";
  }
  return null;
}

/** What is known about the registering player so far; anything not filled in yet is left out. */
export interface LeadSoFar { dob?: string; gender?: Gender; rating?: number }
/** Reads a half-filled form: only values that are valid on their own count. */
export function leadSoFar(draft: { dob: string; gender: string; rating: string }): LeadSoFar {
  const rating = Number(draft.rating);
  return {
    ...(birthDate.safeParse(draft.dob).success ? { dob: draft.dob } : {}),
    ...(draft.gender === "male" || draft.gender === "female" || draft.gender === "other" ? { gender: draft.gender } : {}),
    ...(draft.rating.trim() && rating >= 1 && rating <= 8 ? { rating } : {}),
  };
}

const isJunior = (dob: string, category: Category) => { const age = ageOn(dob, TOURNAMENT.days[category.day]); return age >= 10 && age <= 16; };

/** Why this player can't enter a category with any partner, or null when they might. */
export function leadProblem(category: Category, lead: LeadSoFar): string | null {
  if (category.gender && lead.gender && lead.gender !== category.gender) return category.gender === "male" ? "Men only" : "Women only";
  if (category.minAge && lead.dob && ageOn(lead.dob, TOURNAMENT.days[category.day]) < category.minAge) return `${category.minAge} or older only`;
  if (lead.rating !== undefined && (
    (category.rating === "beginner-intermediate" && lead.rating >= 4.2)
    || (category.rating === "intermediate-advanced" && lead.rating >= 4.5)
    // Not a junior, so this player is the Intermediate one.
    || (category.rating === "intermediate" && lead.rating >= 4.2 && lead.dob !== undefined && !isJunior(lead.dob, category))
    // Even with a partner on the lowest possible rating, 1.0.
    || (category.rating === "beginners" && lead.rating + 1 > 7.2 + 1e-9)
  )) return "Rating too high";
  return null;
}

/** A rated category with a player who has no rating: the venue decides before play. */
export function needsRatingCheck(entry: RegistrationEntry, lead: Player): boolean {
  return Boolean(categoryById(entry.category)?.rating) && [lead, entry.partner].some(player => player && player.rating === null);
}

/** Each player's BBQ is asked once: a partner in several events must have the same choice in all of them. */
/** Each partner once, in the order they first appear: one ID photo each. */
export function partnersOf(entries: RegistrationEntry[]): Player[] {
  const seen = new Map<string, Player>();
  for (const entry of entries) if (entry.partner && !seen.has(playerKey(entry.partner))) seen.set(playerKey(entry.partner), entry.partner);
  return [...seen.values()];
}

export function bbqProblem(lead: Player, entries: RegistrationEntry[]): string | null {
  const seen = new Map<string, Bbq>([[playerKey(lead), lead.bbq]]);
  for (const { partner } of entries) {
    if (!partner) continue;
    const earlier = seen.get(playerKey(partner));
    if (earlier && earlier !== partner.bbq) return `Choose one BBQ option for ${partner.name.trim()}`;
    seen.set(playerKey(partner), partner.bbq);
  }
  return null;
}
/** The same person across entries: their name and mobile number. */
export const playerKey = (player: Pick<Player, "name" | "phone">) => `${player.name.trim().toLowerCase().replace(/\s+/g, " ")}|${player.phone.replace(/\D/g, "").slice(-10)}`;

export function needsGuardian(lead: Player, entries: RegistrationEntry[]): boolean {
  return [lead, ...entries.map(entry => entry.partner)].some(player => player && ageOn(player.dob, TOURNAMENT.days[1]) < 18);
}

export interface Quote { entryFees: number; /** Players paid for, one per event each: BBQ included. */ people: number; discountPercent: DiscountPercent; discount: number; /** The early-bird saving, 0 when it doesn't apply. */ earlyBird: number; codeDiscount: number; total: number }

/** A discount code's terms: percent off, or whole rupees off. */
export interface CodeTerms { kind: "percent" | "flat"; value: number }

/**
 * Fees include unlimited BBQ. Entering more events takes 10% off for two, up to 25% for five or more, singles and
 * doubles alike; a code then comes off what is left. Null until fees are set, or for a category that doesn't exist.
 */
export function quote(entries: Pick<RegistrationEntry, "category">[], fees: EntryFees = ENTRY_FEES, code?: CodeTerms | null, early = false): Quote | null {
  if (!fees.singles || !fees.doubles) return null;
  let entryFees = 0, people = 0;
  for (const entry of entries) {
    const category = categoryById(entry.category);
    if (!category) return null;
    entryFees += fees[category.format]!;
    people += category.format === "doubles" ? 2 : 1;
  }
  const discountPercent = discountFor(entries.length);
  const discount = Math.round(entryFees * discountPercent / 100);
  // Whole rupees, on what's left after the multi-event discount.
  const earlyBird = early ? Math.round((entryFees - discount) * EARLY_BIRD.percent / 10000) * 100 : 0;
  const net = entryFees - discount - earlyBird;
  // Rounded as event tickets are (discountedPrice in lib/coupons.ts).
  const codeDiscount = !code ? 0 : Math.min(net, code.kind === "percent" ? Math.round(net * code.value / 10000) * 100 : code.value * 100);
  return { entryFees, people, discountPercent, discount, earlyBird, codeDiscount, total: net - codeDiscount };
}

export type RegistrationState = "soon" | "open" | "closed";
export function registrationState(now = Date.now(), fees: EntryFees = ENTRY_FEES, closesAt: string = TOURNAMENT.closesAt): RegistrationState {
  if (now >= Date.parse(closesAt)) return "closed";
  return fees.singles && fees.doubles ? "open" : "soon";
}

/** What a member sees of their own registration. */
export interface MyRegistration { id: string; name: string; status: "pending" | "paid"; amount: number; categories: string[] }
