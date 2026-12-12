"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, LoaderCircle } from "lucide-react";

interface ActivityOption { slug: string; name: string; emoji: string }

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const field = "mt-1.5 min-h-11 w-full min-w-0 rounded-lg border border-border-strong bg-surface-elevated px-3 text-base text-white";
const labelClass = "block text-sm font-semibold text-white";
const hint = "mt-1 text-xs text-text-secondary";
const optional = <span className="font-normal text-text-secondary">(optional)</span>;

export function ClubRegistrationForm({ activities }: { activities: ActivityOption[] }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: "", category: activities[0]?.slug ?? "", tagline: "", description: "", baseLocation: "", instagram: "", whatsapp: "", website: "" });
  const [days, setDays] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof values, value: string) => setValues(current => ({ ...current, [key]: value }));

  async function submit(form: React.FormEvent) {
    form.preventDefault();
    if (pending) return;
    setPending(true); setError("");
    try {
      const response = await fetch("/api/organizer/clubs", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ club: { ...values, meetingDays: WEEKDAYS.filter(day => days.includes(day)) } }),
      });
      if (response.status === 401) { router.push(`/login?callbackUrl=${encodeURIComponent(location.pathname)}`); return; }
      const data = await response.json().catch(() => null) as { id?: string; error?: string } | null;
      if (!response.ok || !data?.id) throw new Error(data?.error || "The club could not be registered. Try again.");
      router.push("/organizer?registered=1");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The club could not be registered.");
      setPending(false);
    }
  }

  return <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
    <Link href="/organizer" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-text-secondary hover:text-white"><ArrowLeft size={16} aria-hidden="true" />Organizer workspace</Link>
    <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">Register your club</h1>
    <p className="mt-2 text-sm leading-relaxed text-text-secondary">Tell us about your group. You’ll be its organizer, so you can start drafting sessions right away. The NOIDA.FIT team reviews every new club before it goes public; once it’s approved you can publish your sessions and take RSVPs.</p>

    <form onSubmit={submit} className="mt-6 space-y-6">
      <fieldset className="space-y-4 rounded-xl border border-border-subtle bg-surface p-4 sm:p-6" disabled={pending}>
        <legend className="px-1 text-sm font-bold uppercase tracking-widest text-velocity">Your club</legend>
        <label className={labelClass}>Club name<input required minLength={2} maxLength={128} value={values.name} onChange={change => set("name", change.target.value)} className={field} placeholder="Sector 62 Sunrise Runners" /></label>
        <label className={labelClass}>Activity<select required value={values.category} onChange={change => set("category", change.target.value)} className={field}>
          {activities.length ? activities.map(activity => <option key={activity.slug} value={activity.slug}>{activity.emoji} {activity.name}</option>) : <option value="" disabled>No activities available</option>}
        </select></label>
        <label className={labelClass}>Tagline {optional}<input maxLength={250} value={values.tagline} onChange={change => set("tagline", change.target.value)} className={field} placeholder="Easy 5Ks for every pace, every weekend." /></label>
        <label className={labelClass}>About the club<textarea required minLength={20} maxLength={12000} rows={5} value={values.description} onChange={change => set("description", change.target.value)} className={`${field} py-2`} placeholder="Who you welcome, where you meet, what a first session feels like." /><span className={hint}>At least 20 characters. Plain text only.</span></label>
        <label className={labelClass}>Where you’re based<input required minLength={2} maxLength={100} value={values.baseLocation} onChange={change => set("baseLocation", change.target.value)} className={field} placeholder="Sector 62, Noida" /></label>
        <div>
          <p className={labelClass}>Usual meeting days {optional}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {WEEKDAYS.map(day => <label key={day} className={`inline-flex min-h-11 cursor-pointer items-center rounded-lg border px-3 text-sm font-semibold ${days.includes(day) ? "border-velocity bg-velocity/10 text-white" : "border-border-strong text-text-secondary"}`}>
              <input type="checkbox" className="sr-only" checked={days.includes(day)} onChange={change => setDays(current => change.target.checked ? [...current, day] : current.filter(item => item !== day))} />{day.slice(0, 3)}
            </label>)}
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-4 rounded-xl border border-border-subtle bg-surface p-4 sm:p-6" disabled={pending}>
        <legend className="px-1 text-sm font-bold uppercase tracking-widest text-velocity">Links <span className="font-normal normal-case tracking-normal text-text-secondary">(optional)</span></legend>
        <p className={hint}>Shown on your club page so people can find you. Full links starting with https://.</p>
        <label className={labelClass}>Instagram<input type="url" maxLength={2000} value={values.instagram} onChange={change => set("instagram", change.target.value)} className={field} placeholder="https://instagram.com/yourclub" /></label>
        <label className={labelClass}>WhatsApp group or chat<input type="url" maxLength={2000} value={values.whatsapp} onChange={change => set("whatsapp", change.target.value)} className={field} placeholder="https://chat.whatsapp.com/..." /></label>
        <label className={labelClass}>Website<input type="url" maxLength={2000} value={values.website} onChange={change => set("website", change.target.value)} className={field} placeholder="https://" /></label>
      </fieldset>

      {error && <p className="rounded-lg border border-rose-400/60 bg-rose-400/10 p-3 text-sm text-rose-200" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={pending || !activities.length} className="button-primary inline-flex min-h-11 items-center gap-2 px-5">{pending && <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />}Register club</button>
        <Link href="/organizer" className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold text-text-secondary hover:text-white">Cancel</Link>
      </div>
      <p className="text-xs text-text-secondary">Questions? Email <a href="mailto:hello@noida.fit" className="font-semibold text-velocity">hello@noida.fit</a>.</p>
    </form>
  </div>;
}
