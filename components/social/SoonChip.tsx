"use client";

import { useEffect, useState } from "react";

const istDay = (time: number) => Math.floor((time + 330 * 60_000) / 86_400_000);

/** "Today", "Tomorrow" or "Live now" on an event card, worked out in the browser so cached pages never go stale. */
export function SoonChip({ startsAt, endsAt }: { startsAt?: string; endsAt?: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { const timer = window.setTimeout(() => setNow(Date.now()), 0); return () => window.clearTimeout(timer); }, []);
  const start = Date.parse(startsAt ?? ""), end = Date.parse(endsAt ?? "");
  if (now === null || !Number.isFinite(start) || (Number.isFinite(end) && now >= end)) return null;
  const text = now >= start ? "Live now" : istDay(start) === istDay(now) ? "Today" : istDay(start) === istDay(now) + 1 ? "Tomorrow" : null;
  if (!text) return null;
  return <span className={`rounded-md px-2 py-1.5 font-mono text-[11px] font-bold ${text === "Live now" ? "bg-rose-500 text-white" : "bg-velocity text-slate-950"}`}>{text}</span>;
}
