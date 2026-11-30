import { ListingImage } from "@/components/discovery/ListingImage";
import Link from "next/link";
import type { Community } from "@/types/community";
import { CATEGORY_LABELS } from "@/lib/config";
import { BaseCard } from "./BaseCard";
import { CardMedia } from "./CardMedia";
import { CardCrest } from "./CardCrest";
import { ArrowUpRight, CalendarDays, CheckCircle2, MapPin } from "lucide-react";

export interface CommunityCardProps { community: Community; compact?: boolean; showDemoBadge?: boolean; preloadImage?: boolean; }

export function CommunityCard({ community, preloadImage = false, compact = false, showDemoBadge = true }: CommunityCardProps) {
  const image = community.bannerUrl;
  const label = CATEGORY_LABELS[community.category] ?? community.category;
  const verified = community.verified && !community.demo;
  const demo = community.demo && showDemoBadge;
  const sizes = "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw";
  return (
    <BaseCard category={community.category} className={compact ? "compact-card" : ""}>
      <div className={`listing-card-media motion-photo relative shrink-0 overflow-hidden bg-surface-elevated ${compact ? "card-band" : "aspect-[2/1]"}`}>
        {compact
          ? <CardMedia src={image} category={community.category} alt={community.name} sizes={sizes} variant="band" />
          : <ListingImage src={image} category={community.category} alt={community.name} sizes={sizes} preload={preloadImage} />}
        <div className="absolute inset-x-3 top-3 z-[2] flex flex-wrap items-start justify-between gap-2">
          {!compact ? <span className="listing-chip listing-chip-category min-w-0 [overflow-wrap:anywhere]">{label}</span> : <span />}
          {(verified || demo) && <span className="flex shrink-0 flex-wrap gap-1.5">
            {verified && <span className="listing-chip"><CheckCircle2 className="size-3.5 text-velocity" aria-hidden="true" />Verified</span>}
            {demo && <span className="listing-chip text-[10px] uppercase tracking-wide">Demo</span>}
          </span>}
        </div>
      </div>
      <div className={`flex flex-1 flex-col px-4 pb-4 ${compact ? "pt-3" : "pt-0 sm:px-5 sm:pb-5"}`}>
        {!compact && <CardCrest src={community.crestUrl} name={community.name} lifted />}
        <h3 className={`text-base font-bold leading-snug tracking-tight text-white sm:text-lg ${compact ? "" : "mt-1"}`}><Link href={`/community/${community.slug}`} aria-label={`View ${community.name}`} className="listing-card-link rounded-sm group-hover:text-velocity">{community.name}</Link></h3>
        {!compact && <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-text-secondary">{community.tagline}</p>}
        <div className={compact ? "mt-auto pt-2" : "mt-auto pt-4"}>
          <div className="flex items-end justify-between gap-3 border-t border-border-subtle pt-3">
            <div className="min-w-0 space-y-2.5">
              <p className="listing-meta text-text-secondary"><span className="listing-meta-icon"><MapPin aria-hidden="true" /></span><span className="min-w-0">{community.baseLocation}</span></p>
              {community.meetingDays.length > 0 && <div className="listing-meta text-text-secondary">
                <span className="listing-meta-icon"><CalendarDays aria-hidden="true" /></span>
                <ul aria-label="Meets on" className="flex min-w-0 flex-wrap gap-1.5">{community.meetingDays.map(day => <li key={day} className="listing-tag py-0.5">{day}</li>)}</ul>
              </div>}
            </div>
            <span className="listing-card-go" aria-hidden="true"><ArrowUpRight size={16} /></span>
          </div>
        </div>
      </div>
    </BaseCard>
  );
}
