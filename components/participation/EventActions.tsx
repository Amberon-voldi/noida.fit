"use client";

import type { TicketTier } from "@/lib/ticket-tier-labels";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CalendarPlus, Check, LoaderCircle, Share2 } from "lucide-react";
import { createIcs, googleCalendarUrl } from "@/lib/calendar";
import { formatInr } from "@/lib/pricing";
import { SaveButton } from "@/components/participation/SaveButton";
import { LazyTicketCheckout } from "./LazyTicketCheckout";
import { QuickDetails } from "./QuickDetails";
import { FriendsPanel } from "./FriendsPanel";
import { useEventBooking } from "./useEventBooking";

export interface EventActionsProps {
  /** Ticket types, each with its own price. */
  tiers?: TicketTier[];
  /** A turf slot: one booking covers the group, so there are no friends to add. */
  rental?: boolean;
  eventId: string;
  eventSlug: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  venueName: string;
  communityName?: string;
  price: string;
  /** Display date and time, e.g. "Sat, 15 Nov · 06:00 AM". */
  when: string;
  /** PayU is set up and this is a real listing: tickets are paid online. */
  payOnline?: boolean;
  /** Online payment is off: a spot is booked with a WhatsApp number, and the payment link is sent there. */
  payOnWhatsapp?: boolean;
  /** The mobile number the member last gave, to pre-fill checkout. */
  savedPhone?: string;
  /** The account's name and email, shown when booking to pay on WhatsApp. */
  savedName?: string;
  accountEmail?: string;
  compact?: boolean;
  /** When booking closes (ISO): the end for a session taking late sign-ups. Default: the start. */
  signupClosesAt?: string;
}

function downloadCalendarEvent(props: EventActionsProps): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const calendar = createIcs(props);
  const blob = new Blob([calendar], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${props.eventSlug}.ics`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function EventActions(props: EventActionsProps) {
  const { pricing, booking, hold, holdUntil, due, payDue, pending, feedback, confirmCancel, label, act, showFeedback, disabled, checkout, details } = useEventBooking(props);
  const rsvped = Boolean(booking);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const calendarRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!calendarOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !calendarRef.current?.contains(event.target as Node)) setCalendarOpen(false);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("pointerdown", close); };
  }, [calendarOpen]);

  async function shareEvent(): Promise<void> {
    const url = `${window.location.origin}/event/${props.eventSlug}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: props.title, text: `${props.title} at ${props.venueName}`, url });
        showFeedback("Event shared");
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        showFeedback("Event link copied");
      } else {
        showFeedback("Copy the event URL from your browser");
      }
    } catch {
      // Native share cancellation is intentionally silent.
    }
  }

  const buttonClass = props.compact
    ? "motion-press inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-semibold text-text-secondary transition-colors hover:border-velocity hover:text-white"
    : "motion-press inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:border-velocity hover:bg-surface-hover";

  return (
    <div className={props.compact ? "relative flex flex-wrap items-center gap-2" : "relative space-y-3"}>
      <div className={props.compact ? "flex flex-wrap items-center gap-2" : "grid grid-cols-2 gap-2"}>
        <SaveButton itemType="event" itemId={props.eventId} compact={props.compact} />
        <button
          type="button"
          onClick={act}
          data-booking-action
          disabled={disabled}
          aria-pressed={rsvped}
          className={`${buttonClass} ${confirmCancel ? "border-rose-400 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25" : rsvped ? "border-velocity bg-velocity text-slate-950 hover:bg-velocity-glow" : "bg-velocity text-slate-950 hover:bg-velocity-glow"}`}
        >
          {pending ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : rsvped ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
          <span>{label}</span>
        </button>
        {!props.compact && (
          <>
            <button type="button" onClick={shareEvent} className={buttonClass}>
              <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Share</span>
            </button>
            <span className="relative" ref={calendarRef}>
              <button type="button" onClick={() => setCalendarOpen(open => !open)} aria-expanded={calendarOpen} aria-haspopup="menu" className={`${buttonClass} w-full`}>
                <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add to calendar</span>
              </button>
              {calendarOpen && <span role="menu" className="absolute left-0 right-0 top-full z-20 mt-1 flex flex-col overflow-hidden rounded-xl border border-border-strong bg-surface-elevated text-sm shadow-xl">
                <a role="menuitem" href={(() => { try { return googleCalendarUrl(props); } catch { return "#"; } })()} target="_blank" rel="noopener noreferrer" onClick={() => setCalendarOpen(false)} className="px-3 py-2.5 text-white hover:bg-white/5">Google Calendar</a>
                <button role="menuitem" type="button" onClick={() => { setCalendarOpen(false); try { downloadCalendarEvent(props); showFeedback("Added with reminders a day and 2 hours before"); } catch { showFeedback("Calendar details unavailable. Please check the event schedule."); } }} className="px-3 py-2.5 text-left text-white hover:bg-white/5">Apple / Outlook <span className="text-text-secondary">(.ics, with reminders)</span></button>
              </span>}
            </span>
          </>
        )}
      </div>
      {booking?.amount && !props.compact && <p className="text-xs leading-relaxed text-text-secondary">Spot #{booking.seatNumber} · <span className="font-semibold text-white">{formatInr(booking.amount)} {due ? "due" : "paid"}</span></p>}
      {hold && !props.compact && <p className="text-xs text-text-secondary">Held until <span className="font-semibold text-white">{holdUntil}</span></p>}
      {payDue && !props.compact && <button type="button" onClick={payDue} disabled={pending} className="button-primary w-full">{pending && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}Pay {formatInr(due)}</button>}
      {booking && !props.compact && <FriendsPanel eventId={props.eventId} title={props.title} free={pricing.kind !== "paid"} refreshKey={`${booking.seatNumber}:${booking.paymentStatus}`} />}
      {rsvped && !props.compact && <p className="text-xs text-text-secondary">Check in with your <Link href="/account" className="font-semibold text-velocity underline-offset-2 hover:underline">.fit ID</Link></p>}
      {feedback && <p className="text-[11px] text-velocity" role="status" aria-live="polite">{feedback}</p>}
      <LazyTicketCheckout open={checkout.open} title={props.title} when={props.when} venueName={props.venueName} priceLabel={checkout.priceLabel} amount={checkout.amount} friends={checkout.friends} mode={checkout.mode} savedPhone={checkout.contact?.phone ?? props.savedPhone} savedName={props.savedName ?? checkout.contact?.name} accountEmail={props.accountEmail} pending={pending} error={checkout.error} fullPriceLabel={checkout.fullPriceLabel} coupons={checkout.coupons} tiers={checkout.tiers} onConfirm={checkout.confirm} onClose={checkout.close} />
      <QuickDetails open={details.open} paid={pricing.kind === "paid"} title={props.title} when={props.when} venueName={props.venueName} pending={pending} error={details.error} onSubmit={details.submit} onClose={details.close} />
    </div>
  );
}
