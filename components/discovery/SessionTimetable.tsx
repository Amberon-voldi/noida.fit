"use client";

import { useState } from "react";
import Link from "next/link";
import type { TimetableDay } from "@/lib/timetable";

const parts = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const dayParts = (date: string) => Object.fromEntries(parts.formatToParts(new Date(`${date}T00:00:00Z`)).map(part => [part.type, part.value]));

/** Pick a day, then a session: the booking list on a venue's page. */
export function SessionTimetable({ days }: { days: TimetableDay[] }) {
  // Open on the first day that still has a spot.
  const [date, setDate] = useState(() => (days.find(day => day.sessions.some(session => session.state === "open")) ?? days[0])?.date);
  const selected = days.find(day => day.date === date) ?? days[0];
  if (!selected) return null;
  return <div>
    <div role="group" aria-label="Choose a day" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
      {days.map(day => {
        const on = day.date === selected.date, label = dayParts(day.date);
        return <button key={day.date} type="button" aria-pressed={on} onClick={() => setDate(day.date)}
          className={`flex min-w-16 shrink-0 flex-col items-center rounded-lg border px-3 py-2 ${on ? "border-velocity bg-velocity text-black" : "border-border-strong bg-surface text-white hover:border-velocity"}`}>
          <span className="text-xs font-semibold">{label.weekday}</span><span className="text-xl font-extrabold leading-tight">{label.day}</span><span className="text-xs">{label.month}</span>
        </button>;
      })}
    </div>
    <ul className="mt-3 divide-y divide-border-subtle rounded-xl border border-border-subtle bg-surface">
      {selected.sessions.map(session => <li key={session.slug} className="flex items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-velocity">{session.time}</p>
          <p className="mt-0.5 font-bold text-white">{session.title}</p>
          <p className="mt-0.5 text-sm text-text-secondary">{session.detail}{session.state === "open" && session.spotsLeft ? ` · ${session.spotsLeft} ${session.spotsLeft === 1 ? "spot" : "spots"} left` : ""}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className="text-sm font-bold text-white">{session.price}</span>
          {session.state === "open"
            ? <Link href={`/event/${session.slug}`} aria-label={`Book ${session.title}, ${session.time}`} className="button-primary">Book</Link>
            : <Link href={`/event/${session.slug}`} className="button-secondary">{session.state === "full" ? "Full" : "Closed"}</Link>}
        </div>
      </li>)}
    </ul>
  </div>;
}
