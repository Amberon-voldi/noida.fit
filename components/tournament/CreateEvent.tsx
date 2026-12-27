"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { send } from "./gateway";

const field = "mt-1 block min-h-11 w-full rounded-lg border border-border-strong bg-surface-elevated px-3 text-base text-white";

/** One-time setup: makes the tournament an event, so it is run from the organizer workspace. */
export function CreateEvent({ clubs }: { clubs: { slug: string; name: string }[] }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)));
    setPending(true); setError(null);
    try { await send("/api/admin/tournament/event", { headers: { "Content-Type": "application/json" }, body }); router.refresh(); }
    catch (problem) { setError((problem as Error).message); setPending(false); }
  }
  return <form onSubmit={create} className="mt-5 max-w-xl rounded-xl border border-border-subtle bg-surface p-5">
    <h2 className="text-lg font-bold text-white">Create the event</h2>
    <p className="mt-1 text-sm text-text-secondary">This publishes Winter Rally on noida.fit and turns on discount codes, the guest list and check-in. The club’s organizers can run it.</p>
    <label className="mt-4 block text-sm font-semibold text-white">Club<select name="communitySlug" required defaultValue="" className={field}><option value="" disabled>Choose a club</option>{clubs.map(club => <option key={club.slug} value={club.slug}>{club.name}</option>)}</select></label>
    <div className="mt-4 grid grid-cols-2 gap-3">
      <label className="block text-sm font-semibold text-white">Saturday start<input name="startTime" type="time" required className={field} /></label>
      <label className="block text-sm font-semibold text-white">Sunday finish<input name="endTime" type="time" required className={field} /></label>
    </div>
    {error && <p className="mt-3 text-sm text-rose-300" role="alert">{error}</p>}
    <button className="button-primary mt-5" disabled={pending}>{pending ? "Creating…" : "Create and publish"}</button>
  </form>;
}
