import { z } from "@/lib/zod";
import { indiaDateTime } from "./calendar";
import { isMediaPath } from "./media";
import { MAX_COUPONS_PER_EVENT, storedCouponSchema } from "./coupon-schema";
import { decodePolyline, metresBetween } from "./community/geo";
import { MAX_TICKET_TIERS, ticketTierSchema } from "./ticket-tiers";

export const contentKinds = ["activities", "communities", "places", "events"] as const;
export type ContentKind = (typeof contentKinds)[number];

export const contentIdSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/, "Use a short Appwrite-safe record ID");
const id = contentIdSchema;
const slug = z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use a lowercase hyphenated slug").max(120);
const plainText = (max: number, min = 0) => z.string().trim().min(min).max(max).refine(value => !/<\/?[a-z][^>]*>/i.test(value), "HTML is not allowed");
const safeUrl = z.string().trim().max(2000).url().refine(value => { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }, "Only HTTPS URLs without credentials are allowed");
const imagePath = z.string().trim().max(2000).refine(value => {
  if (/[<>\\\x00-\x20]/.test(value)) return false;
  if (value.startsWith("/media/")) return isMediaPath(value);
  if (value.startsWith("/images/")) {
    try { return new URL(value, "https://noida.fit").pathname.startsWith("/images/") && !decodeURIComponent(value).includes(".."); } catch { return false; }
  }
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; } catch { return false; }
}, "Images must be an uploaded image (/media/...), /images/... or a valid HTTPS URL");
const optionalImage = imagePath.optional();
const optionalUrl = safeUrl.optional();
const category = z.enum(["running", "cycling", "strength", "sports", "wellness", "outdoor"]);
const status = z.enum(["draft", "published", "cancelled"]);
const tags = z.array(plainText(60, 1)).max(20).optional();
/** Accounts the team assigned to run a club or an event (lib/services/organizers.ts). */
const organizerUserIds = z.array(contentIdSchema).max(20).optional();
const common = {
  slug,
  status,
  demo: z.boolean(),
  description: plainText(12000, 20),
  tags,
};

const activityFields = {
  ...common,
  name: plainText(128, 2),
  emoji: plainText(16, 1),
  imageUrl: optionalImage,
};
/** An event's exact meeting spot (lib/community/presence.ts uses it before the venue's coordinates). */
export const meetingPointSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), note: z.string().trim().max(200).optional() }).strict();
/** The organizer's planned route: an encoded polyline (precision 5) of 2–2,000 points and its length. */
export const eventRouteSchema = z.object({
  polyline: z.string().min(4).max(40_000).refine(value => (decodePolyline(value)?.length ?? 0) >= 2 && (decodePolyline(value)?.length ?? 0) <= 2000, "Draw the route again"),
  distanceM: z.number().min(0).max(500_000),
}).strict();
/** Its length, measured along the line (what the editor sends is only a hint). */
export function routeLength(polyline: string): number {
  const points = decodePolyline(polyline) ?? [];
  let total = 0;
  for (let i = 1; i < points.length; i++) total += metresBetween(points[i - 1], points[i]);
  return Math.round(total);
}

const clock24 = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Hiring the venue's turf by the slot (lib/turf.ts). */
const turfSchema = z.object({
  open: z.boolean(), dayPrice: z.number().int().min(1).max(100_000), nightPrice: z.number().int().min(1).max(100_000),
  nightFrom: clock24, nightTo: clock24, turfs: z.number().int().min(1).max(20),
  // "00:00" as the end means midnight that night.
  blocked: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), days: z.array(z.number().int().min(0).max(6)).max(7), from: clock24, to: clock24 }).strict().refine(block => block.to === "00:00" || block.from < block.to, "End after the start; split a time that passes midnight in two").refine(block => block.date || block.days.length, "Pick a date or at least one weekday")).max(100),
}).strict();
const placeFields = {
  ...common,
  name: plainText(128, 2),
  category: plainText(80, 1),
  sector: plainText(100, 1),
  address: plainText(500),
  coordinates: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict(),
  /** Metres around the venue (or an event's meeting point) that count as "at the session" (default 150, at most 500). */
  geofenceRadiusM: z.number().int().min(10).max(500).optional(),
  amenities: z.array(plainText(100, 1)).max(50),
  activities: z.array(slug).max(50),
  activeCommunitiesCount: z.literal(0).default(0),
  publicHours: plainText(200).optional(),
  parkingInfo: plainText(500).optional(),
  priceIndicator: plainText(100).optional(),
  featured: z.boolean().default(false),
  coverImageUrl: optionalImage,
  imageUrl: optionalImage,
  /** The venue's own logo, shown beside its name on its page and cards. */
  logoUrl: optionalImage,
  website: optionalUrl,
  turf: turfSchema.optional(),
};
const captain = z.object({ name: plainText(100, 1), role: plainText(100, 1), avatarUrl: optionalImage, bio: plainText(500).optional() }).strict();
const weekday = z.enum(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
const clockTime = z.string().regex(/^(?:0?[1-9]|1[0-2]):[0-5]\d (AM|PM)$/);
const scheduleItem = z.object({ day: weekday, time: clockTime, sessionType: plainText(120, 1), venueName: plainText(160, 1) }).strict();
const communityFields = {
  ...common,
  name: plainText(128, 2),
  category,
  activityId: id,
  tagline: plainText(250),
  baseLocation: plainText(100),
  primaryVenueSlug: slug.optional(),
  membersCount: z.literal(0).default(0),
  verified: z.boolean().default(false),
  featured: z.boolean().default(false),
  meetingDays: z.array(weekday).max(7),
  captains: z.array(captain).max(20),
  schedule: z.array(scheduleItem).max(100).optional(),
  socialLinks: z.object({ instagram: optionalUrl, whatsapp: optionalUrl, website: optionalUrl, strava: optionalUrl }).strict(),
  bannerUrl: optionalImage,
  crestUrl: optionalImage,
  organizerUserIds,
};
const eventFields = {
  ...common,
  title: plainText(200, 2),
  category,
  activityId: id,
  communitySlug: slug,
  communityName: plainText(128, 1),
  communityCrestUrl: optionalImage,
  venueSlug: slug,
  venueName: plainText(128, 1),
  sector: plainText(100, 1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine(value => !Number.isNaN(Date.parse(value)), "Event date is invalid"),
  startTime: clockTime,
  endTime: clockTime,
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  price: plainText(30, 1),
  capacity: z.number().int().min(1).max(100000),
  attendeesCount: z.literal(0).default(0),
  featured: z.boolean().default(false),
  organizerUserIds,
  /** One organizer, from before an event could have several; saving moves it into organizerUserIds. */
  organizerUserId: id.optional(),
  coverImageUrl: optionalImage,
  imageUrl: optionalImage,
  level: plainText(100).optional(),
  distance: plainText(100).optional(),
  pace: plainText(200).optional(),
  routeOverview: plainText(2000).optional(),
  whatToBring: z.array(plainText(200, 1)).max(30).optional(),
  /** People can sign up after the start (until the end), and the check-in desk can register walk-ins. */
  lateSignup: z.boolean().optional(),
  /** The organizer's own closing time for sign-ups and gift claims (before the end). */
  bookingClosesAt: z.string().datetime({ offset: true }).optional(),
  /** Discount codes for its tickets, each code encrypted (lib/coupons.ts). */
  coupons: z.array(storedCouponSchema).max(MAX_COUPONS_PER_EVENT).optional(),
  /** Ticket types, each with its own price; `price` is the cheapest (lib/ticket-tiers.ts). */
  tiers: z.array(ticketTierSchema).max(MAX_TICKET_TIERS).optional(),
  /** Shown as "7:00 AM onwards": the end time only bounds sign-ups and check-in. */
  openEnded: z.boolean().optional(),
  /** After the event: the organizer's photos (uploaded /media paths), shown in its recap. */
  recapPhotos: z.array(z.string().refine(isMediaPath, "Upload the photo again")).max(24).optional(),
  /** The exact meeting spot in a big venue: the map pin, and the centre for "Recorded at the session". */
  meetingPoint: meetingPointSchema.optional(),
  /** The organizer's planned route, shown on the event and the map, and as its session post's routePreview. */
  route: eventRouteSchema.optional(),
  /** A turf slot (lib/services/turf.ts): booked from its venue's page and kept out of the listings. */
  rental: z.object({ placeId: id, start: clock24 }).strict().optional(),
};

const withId = <T extends z.ZodRawShape>(fields: T) => z.object({ id, ...fields }).strict();
export const contentSchemas = {
  activities: withId(activityFields),
  communities: withId(communityFields),
  places: withId(placeFields),
  events: withId(eventFields),
} as const;
export const contentCreateSchemas = {
  activities: z.object(activityFields).strict(),
  communities: z.object(communityFields).strict(),
  places: z.object(placeFields).strict(),
  events: z.object(eventFields).strict(),
} as const;
export type ContentRecord = { [K in ContentKind]: z.infer<(typeof contentSchemas)[K]> }[ContentKind];

export const contentTemplates: Record<ContentKind, Record<string, unknown>> = {
  activities: { slug: "new-activity", status: "draft", demo: false, description: "A clear, welcoming description for this activity in Noida.", name: "New activity", emoji: "🏃", tags: [] },
  communities: { slug: "new-community", status: "draft", demo: false, description: "Tell people who this community welcomes, where it meets and what a first session feels like.", name: "New community", category: "running", tagline: "A friendly way to move together.", baseLocation: "Noida", activityId: "activity-running", membersCount: 0, verified: false, featured: false, meetingDays: ["Saturday"], captains: [], socialLinks: {} },
  places: { slug: "new-place", status: "draft", demo: false, description: "Describe this place, what people can do there and any access details worth knowing.", name: "New place", category: "Public Park", sector: "Noida", address: "", coordinates: { lat: 28.5355, lng: 77.391 }, amenities: [], activities: [], activeCommunitiesCount: 0, featured: false },
  events: { slug: "new-event", status: "draft", demo: false, description: "Explain the session, who it is for, where to meet and what participants should expect.", title: "New event", category: "running", activityId: "activity-running", communitySlug: "new-community", communityName: "New community", venueSlug: "new-place", venueName: "New place", sector: "Noida", date: "2026-01-01", startTime: "06:00 AM", endTime: "07:00 AM", startsAt: "2026-01-01T06:00:00+05:30", endsAt: "2026-01-01T07:00:00+05:30", price: "FREE", capacity: 20, attendeesCount: 0, featured: false, whatToBring: ["Water bottle"] },
};

export function validateRecord(kind: ContentKind, input: unknown, create = false): ContentRecord {
  return (create ? contentCreateSchemas[kind] : contentSchemas[kind]).parse(input) as ContentRecord;
}

export function validateSchedule(record: ContentRecord): void {
  if (!("startsAt" in record)) return;
  const issue = (path: string, message: string): never => { throw new z.ZodError([{ code: "custom", path: [path], message }]); };
  const start = Date.parse(record.startsAt);
  const end = Date.parse(record.endsAt);
  if (end <= start) issue("endsAt", "Event end must follow start");
  const displayStart = (() => {
    try { return indiaDateTime(record.date, record.startTime).getTime(); } catch { return issue("date", "Event date and time are invalid"); }
  })();
  if (displayStart !== start) issue("startsAt", "Start timestamp must match the date and start time in Asia/Kolkata");
  const endDate = new Date(end + 330 * 60_000).toISOString().slice(0, 10);
  if (indiaDateTime(endDate, record.endTime).getTime() !== end) issue("endsAt", "End timestamp must match the end time in Asia/Kolkata");
}
