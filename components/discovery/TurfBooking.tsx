"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { TurfDay } from "@/lib/turf";

const parts = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const dayParts = (date: string) => Object.fromEntries(parts.formatToParts(new Date(`${date}T00:00:00Z`)).map(part => [part.type, part.value]));
const rupees = (value: number) => `₹${value.toLocaleString("en-IN")}`;

/** Pick a day, then a slot: opens the slot's own page, where it is paid for. */
export function TurfBooking({ placeSlug, days }: { placeSlug: string; days: TurfDay[] }) {
  const router = useRouter();
  const [date, setDate] = useState(() => (days.find(day => day.slots.some(slot => slot.state === "open")) ?? days[0])?.date);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = days.find(day => day.date === date) ?? days[0];
  if (!selected) return null;
  async function book(start: string) {
    setOpening(start); setError(null);
    try {
      const response = await fetch(`/api/app/places/${encodeURIComponent(placeSlug)}/slots`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: selected.date, start }) });
      const data = await response.json().catch(() => null) as { slug?: string; error?: string } | null;
      if (!response.ok || !data?.slug) throw new Error(data?.error);
      router.push(`/event/${data.slug}`);
    } catch (problem) { setError((problem as Error).message || "That slot couldn’t be opened. Try again."); setOpening(null); }
  }
  return <div>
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
    <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
      {selected.slots.map(slot => {
        const open = slot.state === "open";
        const status = opening === slot.start ? "Opening…" : open ? rupees(slot.price) : slot.state === "booked" ? "Booked" : "Not available";
        return <li key={slot.start}><button type="button" disabled={!open || opening !== null} onClick={() => void book(slot.start)}
          className={`min-h-16 w-full rounded-lg border px-3 py-2 text-left ${open ? "border-border-strong bg-surface hover:border-velocity" : "border-border-subtle bg-transparent"}`}>
          <span className={`block text-sm font-semibold ${open ? "text-white" : "text-text-secondary"}`}>{slot.time}</span>
          <span className={`mt-0.5 block text-sm ${open ? "font-bold text-velocity" : "text-text-secondary"}`}>{status}{open && slot.night && opening !== slot.start ? <span className="font-normal text-text-secondary"> · night</span> : null}</span>
        </button></li>;
      })}
    </ul>
  </div>;
}
