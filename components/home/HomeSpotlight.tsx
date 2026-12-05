"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, MapPin } from "lucide-react";

const pad = (value: number) => String(value).padStart(2, "0");

interface Props {
  slug: string;
  title: string;
  dateLabel: string;
  startTime: string;
  venueName: string;
  startsAt?: string;
  endsAt?: string;
  priceLabel: string;
  theme?: "doom" | null;
  logo?: string;
}

/** A slim banner at the top of home for one featured session: what, when, where, and a live countdown. */
export function HomeSpotlight({ slug, title, dateLabel, startTime, venueName, startsAt, endsAt, priceLabel, theme, logo }: Props) {
  const start = Date.parse(startsAt ?? ""), end = Date.parse(endsAt ?? "");
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);
  if (now !== null && Number.isFinite(end) && now >= end) return null;
  const live = now !== null && Number.isFinite(start) && now >= start;
  const left = now === null || !Number.isFinite(start) ? null : Math.max(0, Math.floor((start - now) / 1000));
  const units = left === null ? null : [Math.floor(left / 86400), Math.floor(left / 3600) % 24, Math.floor(left / 60) % 60, left % 60];
  return (
    <Link href={`/event/${slug}`} className="hub-spotlight" data-theme={theme ?? undefined} aria-label={`${title}, ${dateLabel} at ${startTime}, ${venueName}. Get tickets.`}>
      <span className="hub-spotlight-main">
        {logo
          ? <span className="hub-spotlight-logo" role="img" aria-hidden="true" style={{ backgroundImage: `url(${logo})` }} />
          : <span className="hub-spotlight-title">{title}</span>}
        <span className="hub-spotlight-meta">{dateLabel} · {startTime} <span className="hub-spotlight-venue"><MapPin aria-hidden="true" />{venueName}</span></span>
      </span>
      <span className="hub-spotlight-clock" aria-hidden="true">
        {live ? <b className="hub-spotlight-live">Happening now</b>
          : names.map((name, index) => <span key={name} className="hub-spotlight-unit"><b>{units ? pad(units[index]) : "--"}</b><small>{name}</small></span>)}
      </span>
      <span className="hub-spotlight-cta">Tickets {priceLabel}<ArrowRight aria-hidden="true" /></span>
    </Link>
  );
}

const names = ["d", "h", "m", "s"];
