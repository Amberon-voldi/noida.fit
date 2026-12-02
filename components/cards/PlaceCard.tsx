import { ListingImage } from "@/components/discovery/ListingImage";
import Link from "next/link";
import type { Place } from "@/types/place";
import { BaseCard } from "./BaseCard";
import { CardMedia, listingPhoto } from "./CardMedia";
import { CardCrest } from "./CardCrest";
import { ArrowUpRight, Clock3, MapPin } from "lucide-react";

/** `showHours` lets a caller lift an advisory shared by every place into one section note. */
export interface PlaceCardProps { place: Place; compact?: boolean; showDemoBadge?: boolean; showHours?: boolean; preloadImage?: boolean; }

export function PlaceCard({ place, preloadImage = false, compact = false, showDemoBadge = true, showHours = true }: PlaceCardProps) {
  const image = place.coverImageUrl ?? place.imageUrl;
  const illustration = /park|nature|ground/i.test(place.category) ? "outdoor" : /road/i.test(place.category) ? "cycling" : /studio/i.test(place.category) ? "wellness" : "sports";
  const kind = place.category.replaceAll("-", " ");
  const logo = listingPhoto(place.logoUrl);
  const sectorChip = <span className="listing-chip"><MapPin className="size-3.5 text-velocity" aria-hidden="true" />{place.sector}</span>;
  const sizes = "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw";
  return (
    <BaseCard category={illustration} className={compact ? "compact-card" : ""}>
      <div className="listing-poster motion-photo" data-size={compact ? "compact" : undefined}>
        <span className="listing-poster-media">
          {compact
            ? <CardMedia src={image} category={illustration} label={kind} alt={place.name} sizes={sizes} variant="cover" />
            : <ListingImage src={image} category={illustration} alt={place.name} sizes={sizes} preload={preloadImage} />}
        </span>
        <div className="listing-poster-top">
          {logo ? <CardCrest src={logo} name={place.name} lifted /> : sectorChip}
          <span className="flex min-w-0 flex-wrap justify-end gap-1.5">
            {logo && sectorChip}
            {place.demo && showDemoBadge && <span className="listing-chip shrink-0 text-[10px] uppercase tracking-wide">Demo</span>}
          </span>
        </div>
        <div className="listing-poster-body">
          <span className="listing-eyebrow">{kind}</span>
          <h3 className="listing-title"><Link href={`/place/${place.slug}`} aria-label={`View ${place.name}`} className="listing-card-link rounded-sm">{place.name}</Link></h3>
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              {compact && showHours && place.publicHours && <p className="listing-facts"><span className="items-start"><Clock3 className="mt-0.5" aria-hidden="true" /><span className="line-clamp-2">{place.publicHours}</span></span></p>}
              {!compact && place.amenities.length > 0 && <ul aria-label="Amenities" className="flex flex-wrap gap-1.5">
                {place.amenities.slice(0, 2).map((amenity, index) => <li key={`${amenity}-${index}`} className="listing-chip font-medium">{amenity}</li>)}
              </ul>}
            </div>
            <span className="listing-card-go" aria-hidden="true"><ArrowUpRight size={16} /></span>
          </div>
        </div>
      </div>
    </BaseCard>
  );
}
