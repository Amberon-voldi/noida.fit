import type { EarnedBadge } from "@/lib/achievements";
import "./gamification.css";

const earnedDate = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** Earned badges only, for a public .fit ID that already shares its activity. */
export function EarnedBadges({ badges }: { badges: EarnedBadge[] }) {
  return <ul className="earned-badges">{badges.map(badge => <li key={badge.id} className="earned-badge">
    <span className="badge-medal" aria-hidden="true">{badge.emoji}</span>
    <span className="earned-badge-copy"><span className="earned-badge-name">{badge.name}</span><time dateTime={badge.earnedAt}>{earnedDate.format(new Date(badge.earnedAt))}</time></span>
  </li>)}</ul>;
}
