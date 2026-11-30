import Link from "next/link";
import { ArrowUpRight, Clock3, Gauge, MapPin } from "lucide-react";
import type { Event } from "@/types/event";
import { CATEGORY_LABELS, formatDate } from "@/lib/config";
import { SoonChip } from "@/components/social/SoonChip";
import { ListingImage } from "@/components/discovery/ListingImage";
import { CardMedia } from "./CardMedia";
import { CardCrest } from "./CardCrest";
import { SaveButton } from "@/components/participation/SaveButton";
import { BaseCard } from "./BaseCard";

export interface EventCardProps { event: Event; compact?: boolean; showDemoBadge?: boolean; preloadImage?: boolean; }

const dateParts = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });

/** Calendar tile parts for an ISO day, read in IST like formatDate. */
function calendarDay(date: string) {
  const parsed = new Date(`${date}T00:00:00+05:30`);
  if (Number.isNaN(parsed.getTime())) return null;
  const parts = Object.fromEntries(dateParts.formatToParts(parsed).map(part => [part.type, part.value]));
  return { weekday: parts.weekday, day: parts.day, month: parts.month };
}

export function EventCard({ event, preloadImage = false, compact = false, showDemoBadge = true }: EventCardProps) {
  const href = `/event/${event.slug}`;
  const day = calendarDay(event.date);
  const label = CATEGORY_LABELS[event.category] ?? event.category;
  const free = /^free$/i.test(event.price.trim());
  const demo = event.demo && showDemoBadge;
  const sizes = "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw";
  return (
    <BaseCard category={event.category} className={compact ? "compact-card" : ""}>
      <div className={`listing-card-media motion-photo relative shrink-0 overflow-hidden bg-surface-elevated ${compact ? "card-band" : "aspect-[16/10]"}`}>
        {compact
          ? <CardMedia src={event.coverImageUrl ?? event.imageUrl} category={event.category} alt={event.title} sizes={sizes} variant="band" />
          : <ListingImage src={event.coverImageUrl ?? event.imageUrl} category={event.category} alt={event.title} sizes={sizes} preload={preloadImage} />}
        <div className="absolute inset-x-3 top-3 z-[2] flex flex-wrap items-start justify-between gap-2">
          {compact
            ? <span className="flex flex-wrap gap-1.5"><span className="listing-chip font-mono">{formatDate(event.date)}</span><SoonChip startsAt={event.startsAt} endsAt={event.endsAt} /></span>
            : <span className="listing-chip listing-chip-category min-w-0 [overflow-wrap:anywhere]">{label}</span>}
          {demo && <span className="listing-chip shrink-0 text-[10px] uppercase tracking-wide">Demo</span>}
        </div>
        {!compact && <div className="absolute bottom-3 left-3 z-[2] flex items-end gap-2">
          {day
            ? <span className="listing-date"><span className="listing-date-month">{day.month}</span><span className="listing-date-day">{day.day}</span><span className="listing-date-weekday">{day.weekday}</span><span className="sr-only">{formatDate(event.date)}</span></span>
            : <span className="listing-chip font-mono">{formatDate(event.date)}</span>}
          <SoonChip startsAt={event.startsAt} endsAt={event.endsAt} />
        </div>}
      </div>
      <div className={`flex flex-1 flex-col ${compact ? "p-4" : "p-4 sm:p-5"}`}>
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-base font-bold leading-snug tracking-tight text-white sm:text-lg"><Link href={href} aria-label={`View ${event.title}`} className="listing-card-link rounded-sm group-hover:text-velocity">{event.title}</Link></h3>
          <span className="listing-price mt-2.5 shrink-0 [overflow-wrap:anywhere]" data-free={free}>{event.price}</span>
        </div>
        <div className="mt-2 space-y-2.5">
          <p className="listing-meta font-medium text-foreground"><span className="listing-meta-icon"><Clock3 aria-hidden="true" /></span><span className="min-w-0">{event.startTime} · IST</span></p>
          <p className="listing-meta text-text-secondary"><span className="listing-meta-icon"><MapPin aria-hidden="true" /></span><span className="min-w-0">{event.venueName} · {event.sector}</span></p>
          {event.level && <p className="listing-meta text-text-secondary"><span className="listing-meta-icon"><Gauge aria-hidden="true" /></span><span className="min-w-0">{event.level}</span></p>}
        </div>
        <div className={compact ? "mt-auto pt-3" : "mt-auto pt-4"}>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border-subtle pt-3">
            <Link href={`/community/${event.communitySlug}`} className="listing-card-raise motion-press flex min-h-11 min-w-0 flex-[1_1_7rem] items-center gap-2.5 rounded-sm text-xs leading-relaxed text-text-secondary [overflow-wrap:anywhere] hover:text-white">
              <CardCrest src={event.communityCrestUrl} name={event.communityName} />
              <span className="min-w-0">By <span className="font-semibold text-foreground">{event.communityName}</span></span>
            </Link>
            {compact
              ? <span className="listing-card-go" aria-hidden="true"><ArrowUpRight size={16} /></span>
              : <span className="listing-card-raise"><SaveButton itemType="event" itemId={event.id} compact /></span>}
          </div>
        </div>
      </div>
    </BaseCard>
  );
}
