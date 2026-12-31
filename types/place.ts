export interface Place {
  id: string;
  name: string;
  slug: string;
  category: string;
  sector: string;
  address: string;
  coordinates: { lat: number; lng: number };
  /** Metres that count as "at the venue" for "Recorded at the session" (default 150, at most 500). */
  geofenceRadiusM?: number;
  amenities: string[];
  activities?: string[];
  description: string;
  coverImageUrl?: string;
  imageUrl?: string;
  /** The venue's own logo (an uploaded /media path or /images/ file). */
  logoUrl?: string;
  activeCommunitiesCount: number;
  publicHours?: string;
  parkingInfo?: string;
  priceIndicator?: string;
  website?: string;
  /** Hiring its turf by the slot. */
  turf?: import("@/lib/turf").TurfHire;
  featured?: boolean;
  status?: "published" | "cancelled" | "draft";
  demo?: boolean;
  tags?: string[];
}
