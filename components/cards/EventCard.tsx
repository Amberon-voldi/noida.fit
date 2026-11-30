import Link from "next/link";
import { ArrowUpRight, Clock3, MapPin } from "lucide-react";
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
  const day = calendarDay(event.date);
  const free = /^free$/i.test(event.price.trim());
  const sizes = "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw";
  const image = event.coverImageUrl ?? event.imageUrl;
  return (
    <BaseCard category={event.category} className={compact ? "compact-card" : ""}>
      <div className="listing-poster motion-photo" data-size={compact ? "compact" : undefined}>
        <span className="listing-poster-media">
          {compact
            ? <CardMedia src={image} category={event.category} alt={event.title} sizes={sizes} variant="cover" />
            : <ListingImage src={image} category={event.category} alt={event.title} sizes={sizes} preload={preloadImage} />}
        </span>
        <div className="listing-poster-top">
          {day
            ? <span className="listing-date"><span className="listing-date-month">{day.month}</span><span className="listing-date-day">{day.day}</span><span className="listing-date-weekday">{day.weekday}</span><span className="sr-only">{formatDate(event.date)}</span></span>
            : <span className="listing-chip font-mono">{formatDate(event.date)}</span>}
          <span className="flex flex-col items-end gap-2">
            <span className="listing-price" data-free={free}>{event.price}</span>
            {event.demo && showDemoBadge && <span className="listing-chip text-[10px] uppercase tracking-wide">Demo</span>}
          </span>
        </div>
        <div className="listing-poster-body">
          <span className="flex flex-wrap items-center gap-2"><span className="listing-eyebrow">{CATEGORY_LABELS[event.category] ?? event.category}</span><SoonChip startsAt={event.startsAt} endsAt={event.endsAt} /></span>
          <h3 className="listing-title"><Link href={`/event/${event.slug}`} aria-label={`View ${event.title}`} className="listing-card-link rounded-sm">{event.title}</Link></h3>
          <p className="listing-facts">
            <span className="shrink-0"><Clock3 aria-hidden="true" />{event.startTime}</span>
            <span title={`${event.venueName} · ${event.sector}`}><MapPin aria-hidden="true" /><span className="listing-ellipsis">{event.venueName}</span></span>
          </p>
        </div>
      </div>
      <div className="listing-footer">
        <Link href={`/community/${event.communitySlug}`} className="listing-card-raise motion-press flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-sm text-[13px] font-semibold text-foreground hover:text-velocity">
          <CardCrest src={event.communityCrestUrl} name={event.communityName} />
          <span className="sr-only">Hosted by </span><span className="min-w-0 truncate [overflow-wrap:normal]">{event.communityName}</span>
        </Link>
        {compact
          ? <span className="listing-card-go" aria-hidden="true"><ArrowUpRight size={16} /></span>
          : <span className="listing-card-raise"><SaveButton itemType="event" itemId={event.id} compact /></span>}
      </div>
    </BaseCard>
  );
}
