import Link from "next/link";
import { Flame, Users } from "lucide-react";
import type { GoingSnapshot } from "@/lib/services/going";

/** Faces of members who chose to be shown, the going count, and urgency: booked today, spots left. */
export function WhoIsGoing({ snapshot, communityName }: { snapshot: GoingSnapshot; communityName?: string }) {
  const { going, faces, fromClub, bookedToday, spotsLeft, capacity } = snapshot;
  if (!going && spotsLeft === undefined) return null;
  const shown = faces.slice(0, 7);
  const others = Math.max(0, going - shown.length);
  const scarce = spotsLeft !== undefined && capacity !== undefined && spotsLeft > 0 && spotsLeft <= Math.max(10, Math.ceil(capacity * 0.2));
  return <section aria-labelledby="going-heading" className="rounded-xl border border-border-subtle bg-surface p-4 sm:p-5">
    <div className="flex flex-wrap items-center gap-3">
      {shown.length > 0 && <ul className="flex -space-x-2" aria-label="Some of the people going">
        {shown.map((face, index) => <li key={`${face.name}-${index}`} title={face.name}
          className="going-face flex size-9 items-center justify-center rounded-full border-2 border-surface text-sm font-bold text-slate-950"
          style={{ background: `hsl(${face.hue} 85% 68%)`, animationDelay: `${index * 70}ms` }}>
          <span aria-hidden="true">{face.initial}</span><span className="sr-only">{face.name}</span>
        </li>)}
        {others > 0 && <li className="going-face flex h-9 min-w-9 items-center justify-center rounded-full border-2 border-surface bg-surface-elevated px-2 text-xs font-bold text-white" style={{ animationDelay: `${shown.length * 70}ms` }}>+{others}</li>}
      </ul>}
      <div className="min-w-0">
        <h2 id="going-heading" className="flex items-center gap-1.5 font-bold text-white">{!shown.length && <Users size={16} className="text-velocity" aria-hidden="true" />}{going ? `${going} going` : "Be the first to book"}</h2>
        <p className="text-xs text-text-secondary">
          {shown.length ? `${shown.slice(0, 2).map(face => face.name).join(", ")}${going > 2 ? " and others" : ""}` : going ? "Join them" : "Grab a spot and get the crew started"}
          {fromClub > 0 && communityName ? ` · ${fromClub} from ${communityName}` : ""}
        </p>
      </div>
    </div>
    {(bookedToday > 0 || scarce || spotsLeft === 0) && <div className="mt-3 flex flex-wrap gap-2">
      {bookedToday > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-orange-400/15 px-2.5 py-1 text-xs font-semibold text-orange-300"><Flame size={13} aria-hidden="true" />{bookedToday} booked today</span>}
      {spotsLeft === 0 ? <span className="rounded-full bg-rose-400/15 px-2.5 py-1 text-xs font-semibold text-rose-300">Sold out</span>
        : scarce && <span className="going-pulse rounded-full bg-velocity/15 px-2.5 py-1 text-xs font-semibold text-velocity">Only {spotsLeft} spot{spotsLeft === 1 ? "" : "s"} left</span>}
    </div>}
    <p className="mt-3 text-[11px] text-text-secondary">Want your name here? <Link href="/account#settings" className="underline hover:text-white">Turn it on in settings</Link>.</p>
  </section>;
}
