import Link from "next/link";
import { ArrowUpRight, Flame, Sparkles } from "lucide-react";
import type { StreakNudge as Nudge } from "@/lib/achievements";
import "./gamification.css";

const when = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/** The account page's streak prompt, with the next one or two sessions to keep (or start) a streak. */
export function StreakNudge({ nudge }: { nudge: Nudge }) {
  if (nudge.kind === "safe") {
    return <div className="streak-nudge is-safe" role="note">
      <span className="streak-nudge-icon" aria-hidden="true"><Flame size={18} /></span>
      <div className="streak-nudge-copy"><p className="streak-nudge-title">{nudge.streakWeeks}-week streak · this week counts</p><p className="streak-nudge-text">You’re checked in for this week. See you next week.</p></div>
    </div>;
  }
  const keep = nudge.kind === "keep";
  return <section className={`streak-nudge ${keep ? "is-keep" : "is-start"}`} aria-labelledby="streak-nudge-heading">
    <span className="streak-nudge-icon" aria-hidden="true">{keep ? <Flame size={18} /> : <Sparkles size={18} />}</span>
    <div className="streak-nudge-copy">
      <h3 id="streak-nudge-heading" className="streak-nudge-title">{keep ? `Keep your ${nudge.streakWeeks}-week streak alive` : "Start a streak"}</h3>
      <p className="streak-nudge-text">{keep ? "Get checked in at a session by Sunday night." : "Get checked in at a session this week, then again next week."}</p>
      {nudge.events.length ? <ul className="streak-nudge-events">{nudge.events.map(event => <li key={event.id}>
        <Link href={`/event/${event.slug}`} className="streak-nudge-event">
          <span className="streak-nudge-when">{when.format(new Date(event.startsAt))} · {event.startTime}</span>
          <span className="streak-nudge-name">{event.title}</span>
          <span className="streak-nudge-meta">{event.going ? "You’re going" : event.club ? `Your club · ${event.communityName}` : event.communityName}</span>
          <ArrowUpRight className="streak-nudge-arrow" size={16} aria-hidden="true" />
        </Link>
      </li>)}</ul> : <Link href="/events" className="member-text-action">Find a session<ArrowUpRight size={16} aria-hidden="true" /></Link>}
    </div>
  </section>;
}
