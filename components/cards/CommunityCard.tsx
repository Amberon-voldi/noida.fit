import { ListingImage } from "@/components/discovery/ListingImage";
import Link from "next/link";
import type { Community } from "@/types/community";
import { CATEGORY_LABELS } from "@/lib/config";
import { BaseCard } from "./BaseCard";
import { CardMedia } from "./CardMedia";
import { CardCrest } from "./CardCrest";
import { ArrowUpRight, CheckCircle2, MapPin } from "lucide-react";

export interface CommunityCardProps { community: Community; compact?: boolean; showDemoBadge?: boolean; preloadImage?: boolean; }

const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function CommunityCard({ community, preloadImage = false, compact = false, showDemoBadge = true }: CommunityCardProps) {
  const verified = community.verified && !community.demo;
  const demo = community.demo && showDemoBadge;
  const meets = new Set(community.meetingDays.map(day => day.toLowerCase()));
  const sizes = "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw";
  return (
    <BaseCard category={community.category} className={compact ? "compact-card" : ""}>
      <div className="listing-poster motion-photo" data-size={compact ? "compact" : undefined}>
        <span className="listing-poster-media">
          {compact
            ? <CardMedia src={community.bannerUrl} category={community.category} alt={community.name} sizes={sizes} variant="cover" />
            : <ListingImage src={community.bannerUrl} category={community.category} alt={community.name} sizes={sizes} preload={preloadImage} />}
        </span>
        <div className="listing-poster-top">
          <CardCrest src={community.crestUrl} name={community.name} lifted />
          {(verified || demo) && <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
            {verified && <span className="listing-chip"><CheckCircle2 className="size-3.5 text-velocity" aria-hidden="true" />Verified</span>}
            {demo && <span className="listing-chip text-[10px] uppercase tracking-wide">Demo</span>}
          </span>}
        </div>
        <div className="listing-poster-body">
          <span className="listing-eyebrow">{CATEGORY_LABELS[community.category] ?? community.category} club</span>
          <h3 className="listing-title"><Link href={`/community/${community.slug}`} aria-label={`View ${community.name}`} className="listing-card-link rounded-sm">{community.name}</Link></h3>
          <p className="listing-facts"><span><MapPin aria-hidden="true" /><span className="listing-ellipsis">{community.baseLocation}</span></span></p>
          <div className="mt-1 flex items-end justify-between gap-3">
            {community.meetingDays.length > 0
              ? <ul aria-label="Meets on" className="listing-week">{WEEK.map(day => meets.has(day.toLowerCase())
                  ? <li key={day} data-on="true"><span aria-hidden="true">{day[0]}</span><span className="sr-only">{day}</span></li>
                  : <li key={day} aria-hidden="true">{day[0]}</li>)}</ul>
              : <span />}
            <span className="listing-card-go" aria-hidden="true"><ArrowUpRight size={16} /></span>
          </div>
        </div>
      </div>
    </BaseCard>
  );
}
