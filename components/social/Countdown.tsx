"use client";

import { useEffect, useState } from "react";

const MINUTE = 60_000;

function label(start: number, end: number, now: number, startLabel = "Starts in"): string | null {
  if (now >= end) return null;
  if (now >= start) return "Happening now";
  const minutes = Math.ceil((start - now) / MINUTE);
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60), mins = minutes % 60;
  if (days > 0) return `${startLabel} ${days}d ${hours}h`;
  if (hours > 0) return `${startLabel} ${hours}h ${mins}m`;
  return `${startLabel} ${mins} min`;
}

/** A live "Starts in 2d 4h" chip that ticks each minute, "Happening now" during the session, and nothing after. */
export function Countdown({ startsAt, endsAt, startLabel }: { startsAt?: string; endsAt?: string; startLabel?: string }) {
  const start = Date.parse(startsAt ?? ""), end = Date.parse(endsAt ?? "");
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 30_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);
  if (now === null || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  const text = label(start, end, now, startLabel);
  if (!text) return null;
  const live = now >= start;
  return <span data-countdown={live ? "live" : "soon"} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${live ? "bg-rose-500/20 text-rose-200" : "bg-velocity/15 text-velocity"}`} role="timer" aria-live="off">
    <span className={`size-1.5 rounded-full ${live ? "animate-pulse bg-rose-400" : "bg-velocity"}`} aria-hidden="true" />{text}
  </span>;
}
