"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { TURF_SLOT_MINUTES, type TurfDay, type TurfSlotView } from "@/lib/turf";
import { TurfCheckout, type TurfAccount } from "./TurfCheckout";

const parts = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const dayParts = (date: string) => Object.fromEntries(parts.formatToParts(new Date(`${date}T00:00:00Z`)).map(part => [part.type, part.value]));
const rupees = (value: number) => `₹${value.toLocaleString("en-IN")}`;

/** Back from PayU without a booking (components/turf/TurfBookingPage.tsx sends them here). */
const OUTCOMES: Record<string, string> = {
  failed: "The payment didn’t go through, so this slot isn’t booked yet.",
  pending: "We’re still confirming your payment. Don’t pay again: your booking shows in your account once it clears.",
  refund: "Your payment came through, but this slot couldn’t be booked. It’s flagged for a refund.",
};

/** Slots in a row at the same price. */
function groups(slots: TurfSlotView[]): TurfSlotView[][] {
  const out: TurfSlotView[][] = [];
  for (const slot of slots) if (out.at(-1)?.[0].night === slot.night) out.at(-1)!.push(slot); else out.push([slot]);
  return out;
}

interface Props extends TurfAccount {
  placeSlug: string;
  days: TurfDay[];
  /** "2027-01-14T03:00": the slot they were booking before signing in or paying. */
  slot?: string;
  outcome?: string;
  /** Back from signing in: carry on with `slot`. */
  resume?: boolean;
}

/** Pick a day, tap a slot, pay: all on the venue's page. */
export function TurfBooking({ placeSlug, days, slot, outcome, resume = false, ...account }: Props) {
  const router = useRouter();
  const [wantedDate, wantedStart] = (slot ?? "").split("T");
  const wanted = days.find(day => day.date === wantedDate)?.slots.find(item => item.start === wantedStart);
  const [date, setDate] = useState(() => (wanted ? wantedDate : (days.find(day => day.slots.some(item => item.state === "open")) ?? days[0])?.date));
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(() => outcome && Object.hasOwn(OUTCOMES, outcome) ? outcome : null);
  /** The slot being paid for. `at` starts a fresh checkout each time one is tapped. */
  const [chosen, setChosen] = useState<{ at: number; id: string; slug: string; date: string; slot: TurfSlotView } | null>(null);
  const started = useRef(false);

  async function book(day: string, picked: TurfSlotView) {
    setOpening(`${day}T${picked.start}`); setError(null); setNotice(null);
    // Signing in comes back to this address, with the slot in it.
    const url = new URL(window.location.href);
    url.searchParams.delete("book"); url.searchParams.delete("payment"); url.searchParams.set("slot", `${day}T${picked.start}`);
    window.history.replaceState(null, "", url.pathname + url.search);
    try {
      const response = await fetch(`/api/app/places/${encodeURIComponent(placeSlug)}/slots`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: day, start: picked.start }) });
      const data = await response.json().catch(() => null) as { id?: string; slug?: string; error?: string } | null;
      if (!response.ok || !data?.id || !data.slug) throw new Error(data?.error);
      setChosen({ at: Date.now(), id: data.id, slug: data.slug, date: day, slot: picked });
    } catch (problem) { setError((problem as Error).message || "That slot couldn’t be opened. Try again."); router.refresh(); }
    setOpening(null);
  }

  useEffect(() => {
    if (started.current || !resume || !wanted) return;
    started.current = true;
    queueMicrotask(() => void book(wantedDate, wanted));
    // Once, for the slot the page was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = days.find(day => day.date === date) ?? days[0];
  if (!selected) return null;
  return <div>
    {notice && <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-strong bg-surface p-4 text-sm text-white">
      <p className="min-w-0 flex-1 basis-56">{OUTCOMES[notice]}</p>
      {notice === "failed" && wanted && <button type="button" className="button-primary" disabled={opening !== null} onClick={() => void book(wantedDate, wanted)}>Try again</button>}
    </div>}
    <div role="group" aria-label="Choose a day" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
      {days.map(day => {
        const on = day.date === selected.date, label = dayParts(day.date);
        return <button key={day.date} type="button" aria-pressed={on} disabled={opening !== null} onClick={() => { setDate(day.date); setError(null); }}
          className={`flex min-w-16 shrink-0 flex-col items-center rounded-lg border px-3 py-2 ${on ? "border-velocity bg-velocity text-black" : "border-border-strong bg-surface text-white hover:border-velocity"}`}>
          <span className="text-xs font-semibold">{label.weekday}</span><span className="text-xl font-extrabold leading-tight">{label.day}</span><span className="text-xs">{label.month}</span>
        </button>;
      })}
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
    {groups(selected.slots).map(slots => <section key={slots[0].start} className="mt-5">
      <h3 className="flex items-baseline justify-between gap-3 text-sm"><span className="font-semibold text-white">{slots[0].night ? "Night" : "Day"}</span><span className="text-text-secondary"><span className="font-bold text-velocity">{rupees(slots[0].price)}</span> for {TURF_SLOT_MINUTES / 60} hours</span></h3>
      <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {slots.map(item => {
          const open = item.state === "open", busy = opening === `${selected.date}T${item.start}`;
          return <li key={item.start}><button type="button" disabled={!open || opening !== null} onClick={() => void book(selected.date, item)}
            className={`min-h-12 w-full rounded-lg border px-2 py-2 text-center text-sm ${open ? `bg-surface font-semibold text-white hover:border-velocity ${busy ? "border-velocity" : "border-border-strong"}` : "border-border-subtle bg-transparent text-text-secondary"}`}>
            <span className={open ? "" : "line-through"}>{item.time}</span>{!open && <span className="block text-xs">{item.state === "booked" ? "Booked" : "Not available"}</span>}
          </button></li>;
        })}
      </ul>
    </section>)}
    {chosen && <TurfCheckout key={chosen.at} {...account} eventId={chosen.id} slug={chosen.slug} date={chosen.date} time={chosen.slot.time} start={chosen.slot.start} price={chosen.slot.price} />}
  </div>;
}
