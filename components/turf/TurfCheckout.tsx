"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { LazyTicketCheckout } from "@/components/participation/LazyTicketCheckout";
import { QuickDetails } from "@/components/participation/QuickDetails";
import { useEventBooking } from "@/components/participation/useEventBooking";
import { useParticipation } from "@/components/participation/useParticipation";
import { formatDate } from "@/lib/config";
import { paidPrice } from "@/lib/pricing";
import { TURF_SLOT_MINUTES } from "@/lib/turf";

export interface TurfAccount { venueName: string; payOnline: boolean; payOnWhatsapp: boolean; savedPhone?: string; savedName?: string; accountEmail?: string }
interface Props extends TurfAccount { eventId: string; slug: string; date: string; time: string; start: string; price: number }

/** Opens straight away for the slot just tapped: sign in if needed, then pay. */
export function TurfCheckout({ eventId, slug, date, time, start, price, venueName, payOnline, payOnWhatsapp, savedPhone, savedName, accountEmail }: Props) {
  const router = useRouter();
  const state = useParticipation();
  const booked = `/event/${slug}`;
  const { booking, act, pending, feedback, checkout, details } = useEventBooking({
    eventId, date, startTime: start, price: paidPrice(price), payOnline, payOnWhatsapp, rental: true, donePath: booked,
    signupClosesAt: new Date(`${date}T${start}:00+05:30`).toISOString(),
  });
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !state.loaded) return;
    opened.current = true;
    if (booking) router.push(booked); else queueMicrotask(act);
  }, [state.loaded, booking, booked, act, router]);

  const sheet = { title: time, when: formatDate(date), venueName, pending };
  return <>
    {feedback && <p role="status" className="mt-3 text-sm text-text-secondary">{feedback}</p>}
    <LazyTicketCheckout {...sheet} open={checkout.open} eyebrow="Book the turf" itemLabel={`Turf for ${TURF_SLOT_MINUTES / 60} hours`} priceLabel={checkout.priceLabel} amount={checkout.amount} mode={checkout.mode} savedPhone={checkout.contact?.phone ?? savedPhone} savedName={savedName ?? checkout.contact?.name} accountEmail={accountEmail} error={checkout.error} fullPriceLabel={checkout.fullPriceLabel} coupons={checkout.coupons} onConfirm={checkout.confirm} onClose={checkout.close} />
    <QuickDetails {...sheet} open={details.open} paid rental error={details.error} onSubmit={details.submit} onClose={details.close} />
  </>;
}
