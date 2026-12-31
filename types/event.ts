import { ActivityCategory } from "./community";

export interface Event {
  id: string;
  title: string;
  slug: string;
  category: ActivityCategory;
  activityId?: string;
  communitySlug: string;
  communityName: string;
  communityCrestUrl?: string;
  venueSlug: string;
  venueName: string;
  sector: string;
  date: string; // ISO "YYYY-MM-DD"
  startsAt?: string;
  endsAt?: string;
  startTime: string; // "05:45 AM"
  endTime: string;
  price: string; // "FREE" or "₹200"
  distance?: string;
  pace?: string;
  level?: string;
  description: string;
  routeOverview?: string;
  whatToBring?: string[];
  featured: boolean;
  attendeesCount: number;
  capacity?: number;
  coverImageUrl?: string;
  imageUrl?: string;
  /** Organizer views only (lib/data.ts getOrganizerEvents): the accounts assigned to run this event. */
  organizerUserIds?: string[];
  status?: "published" | "cancelled" | "draft";
  /** Sign-ups stay open until the end, and the check-in desk can register walk-ins. */
  lateSignup?: boolean;
  /** The organizer's own closing time for sign-ups and gift claims (ISO). Unset: the start, or the end with lateSignup. */
  bookingClosesAt?: string;
  /** Ticket types, each with its own whole-rupee price; `price` is the cheapest. */
  tiers?: import("@/lib/ticket-tiers").TicketTier[];
  /** Shown as "07:00 AM onwards": the end time only bounds sign-ups and check-in. */
  openEnded?: boolean;
  /** After the event: the organizer's photos (/media paths), shown in its recap. */
  recapPhotos?: string[];
  /** The exact meeting spot (a park is big): the map pin, and the centre for "Recorded at the session". */
  meetingPoint?: { lat: number; lng: number; note?: string };
  /** The organizer's planned route (encoded polyline, precision 5). */
  route?: { polyline: string; distanceM: number };
  /** A turf slot booked from its venue's page, not a listed session. */
  rental?: { placeId: string; start: string };
  demo?: boolean;
  tags?: string[];
}
