"use client";

import { useEffect, useRef } from "react";
import type { BadgeStatus } from "@/lib/achievements";
import "./gamification.css";

const earnedDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

function readSeen(key: string): Set<string> | null {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return null;
  }
}

function writeSeen(key: string, ids: string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(ids));
  } catch { /* Private mode or blocked storage: the reveal may simply play again next time. */ }
}

/**
 * Every badge: earned ones in colour with their date, locked ones greyed with how to earn them and
 * progress. Badges this browser hasn't seen earned yet get a one-time reveal (skipped with reduced motion,
 * and when storage is unavailable, so it never replays on every visit).
 */
export function BadgeGrid({ badges, storageKey }: { badges: BadgeStatus[]; storageKey: string }) {
  const gridRef = useRef<HTMLUListElement>(null);
  const announceRef = useRef<HTMLParagraphElement>(null);
  const earnedIds = badges.filter(badge => badge.earned).map(badge => badge.id).join(",");

  useEffect(() => {
    const grid = gridRef.current;
    const earned = earnedIds ? earnedIds.split(",") : [];
    const seen = readSeen(storageKey);
    if (!grid || !seen) return;
    const fresh = earned.filter(id => !seen.has(id));
    if (!fresh.length) return;
    writeSeen(storageKey, [...new Set([...seen, ...earned])]);
    const tiles = fresh.map(id => grid.querySelector<HTMLElement>(`[data-badge="${id}"]`)).filter((tile): tile is HTMLElement => Boolean(tile));
    for (const tile of tiles) tile.dataset.fresh = "true";
    const names = tiles.map(tile => tile.dataset.name).filter(Boolean);
    if (announceRef.current && names.length) announceRef.current.textContent = `New badge${names.length > 1 ? "s" : ""} earned: ${names.join(", ")}`;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !grid.animate) return;
    const animations = tiles.flatMap((tile, index) => {
      const delay = 200 + Math.min(index, 6) * 140;
      const medal = tile.querySelector<HTMLElement>(".badge-medal");
      return [
        tile.animate([
          { opacity: 0, transform: "translateY(10px) scale(.86)" },
          { opacity: 1, transform: "translateY(0) scale(1.04)", offset: .6 },
          { opacity: 1, transform: "none" },
        ], { duration: 620, delay, easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" }),
        ...(medal ? [medal.animate([
          { boxShadow: "0 0 0 0 rgba(157, 220, 46, .7)" },
          { boxShadow: "0 0 0 14px rgba(157, 220, 46, 0)" },
        ], { duration: 900, delay: delay + 260, easing: "ease-out" })] : []),
      ];
    });
    return () => animations.forEach(animation => animation.cancel());
  }, [earnedIds, storageKey]);

  return <>
    <ul ref={gridRef} className="badge-grid" aria-label="Badges">
      {badges.map(badge => {
        const showProgress = !badge.earned && badge.target > 1;
        return <li key={badge.id} data-badge={badge.id} data-name={badge.name} className={`badge-tile ${badge.earned ? "is-earned" : "is-locked"}`}>
          <span className="badge-medal" aria-hidden="true">{badge.emoji}</span>
          <span className="badge-name">{badge.name}<span className="badge-new">New</span></span>
          {badge.earned && badge.earnedAt
            ? <span className="badge-detail"><span className="sr-only">Earned </span><time dateTime={badge.earnedAt}>{earnedDate.format(new Date(badge.earnedAt))}</time></span>
            : <span className="badge-detail"><span className="sr-only">Locked. </span>{badge.howTo}</span>}
          {showProgress && <span className="badge-progress" aria-label={`Progress ${badge.progress} of ${badge.target}`}>
            <span className="badge-progress-track" aria-hidden="true"><span style={{ width: `${(badge.progress / badge.target) * 100}%` }} /></span>
            <span className="badge-progress-count" aria-hidden="true">{badge.progress}/{badge.target}</span>
          </span>}
        </li>;
      })}
    </ul>
    <p ref={announceRef} className="sr-only" role="status" aria-live="polite" />
  </>;
}
