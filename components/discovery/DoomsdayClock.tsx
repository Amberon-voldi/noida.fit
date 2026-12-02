"use client";

import { useEffect, useState } from "react";

const pad = (value: number) => String(value).padStart(2, "0");

/** A live DD:HH:MM:SS countdown to a Doomverse event, "The Doomverse is here" while it runs, and nothing after. */
export function DoomsdayClock({ startsAt, endsAt }: { startsAt?: string; endsAt?: string }) {
  const start = Date.parse(startsAt ?? ""), end = Date.parse(endsAt ?? "");
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);
  if (!Number.isFinite(start) || !Number.isFinite(end) || (now !== null && now >= end)) return null;
  if (now !== null && now >= start) return <p className="doom-clock doom-clock-live" role="status"><span className="doom-clock-label">The Doomverse is here</span></p>;
  const left = now === null ? null : Math.max(0, Math.floor((start - now) / 1000));
  const units = left === null ? null : [Math.floor(left / 86400), Math.floor(left / 3600) % 24, Math.floor(left / 60) % 60, left % 60];
  const names = ["Days", "Hrs", "Min", "Sec"];
  const spoken = units ? `${units[0]} days ${units[1]} hours until the Doomverse` : "Countdown to the Doomverse";
  return (
    <div className="doom-clock" role="timer" aria-live="off" aria-label={spoken}>
      <span className="doom-clock-label" aria-hidden="true">Until Doomverse</span>
      <span className="doom-clock-digits" aria-hidden="true">
        {names.map((name, index) => <span key={name} className="doom-clock-unit"><b>{units ? pad(units[index]) : "--"}</b><small>{name}</small></span>)}
      </span>
    </div>
  );
}
