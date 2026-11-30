import { ListingImage } from "@/components/discovery/ListingImage";
import Link from "next/link";
import type { Place } from "@/types/place";
import { BaseCard } from "./BaseCard";
import { CardMedia } from "./CardMedia";
import { ArrowUpRight, Clock3, MapPin } from "lucide-react";

/** `showHours` lets a caller lift an advisory shared by every place into one section note. */
export interface PlaceCardProps { place: Place; compact?: boolean; showDemoBadge?: boolean; showHours?: boolean; preloadImage?: boolean; }

export function PlaceCard({ place, preloadImage = false, compact = false, showDemoBadge = true, showHours = true }: PlaceCardProps) {
  const image = place.coverImageUrl ?? place.imageUrl;
  const illustration = /park|nature|ground/i.test(place.category) ? "outdoor" : /road/i.test(place.category) ? "cycling" : /studio/i.test(place.category) ? "wellness" : "sports";
  const kind = place.category.replaceAll("-", " ");
  const demo = place.demo && showDemoBadge;
  const sizes = "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw";
  return (
    <BaseCard category={illustration} className={compact ? "compact-card" : ""}>
      <div className={`listing-card-media motion-photo relative shrink-0 overflow-hidden bg-surface-elevated ${compact ? "card-band" : "aspect-[16/10]"}`}>
        {compact
          ? <CardMedia src={image} category={illustration} label={kind} alt={place.name} sizes={sizes} variant="band" />
          : <ListingImage src={image} category={illustration} alt={place.name} sizes={sizes} preload={preloadImage} />}
        <div className="absolute inset-x-3 top-3 z-[2] flex flex-wrap items-start justify-between gap-2">
          {!compact ? <span className="listing-chip listing-chip-category min-w-0 [overflow-wrap:anywhere]">{kind}</span> : <span />}
          {demo && <span className="listing-chip shrink-0 text-[10px] uppercase tracking-wide">Demo</span>}
        </div>
        {!compact && <span className="listing-chip absolute bottom-3 left-3 z-[2]"><MapPin className="size-3.5 text-velocity" aria-hidden="true" />{place.sector}</span>}
      </div>
      <div className={`flex flex-1 flex-col ${compact ? "p-4" : "p-4 sm:p-5"}`}>
        <h3 className="text-base font-bold leading-snug tracking-tight text-white sm:text-lg"><Link href={`/place/${place.slug}`} aria-label={`View ${place.name}`} className="listing-card-link rounded-sm group-hover:text-velocity">{place.name}</Link></h3>
        {!compact && <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-text-secondary">{place.description}</p>}
        <div className={compact ? "mt-auto pt-2" : "mt-auto pt-4"}>
          <div className="flex items-end justify-between gap-3 border-t border-border-subtle pt-3">
            <div className="min-w-0 space-y-2.5 text-text-secondary">
              {compact && <p className="listing-meta"><span className="listing-meta-icon"><MapPin aria-hidden="true" /></span><span className="min-w-0">{place.sector}</span></p>}
              {compact && showHours && place.publicHours && <p className="listing-meta"><span className="listing-meta-icon"><Clock3 aria-hidden="true" /></span><span className="min-w-0">{place.publicHours}</span></p>}
              {!compact && place.amenities.length > 0 && <ul aria-label="Amenities" className="flex flex-wrap gap-1.5">
                {place.amenities.slice(0, 3).map((amenity, index) => <li key={`${amenity}-${index}`} className="listing-tag">{amenity}</li>)}
              </ul>}
            </div>
            <span className="listing-card-go" aria-hidden="true"><ArrowUpRight size={16} /></span>
          </div>
        </div>
      </div>
    </BaseCard>
  );
}
