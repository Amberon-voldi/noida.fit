"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ImagePlus, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { isMediaPath, MEDIA_ACCEPT, MEDIA_MAX_BYTES } from "@/lib/media";
import { indiaLocalToIso, isoToIndiaLocal } from "@/lib/booking-window";
import { MAX_TICKET_RUPEES, paidPrice, parseEventPrice } from "@/lib/pricing";
import { MAX_REPEAT_SESSIONS, MAX_REPEAT_WEEKS, repeatDates, WEEKDAYS } from "@/lib/repeat";
import { MAX_TICKET_TIERS, type TicketTier } from "@/lib/ticket-tier-labels";

export interface EditorOption { slug: string; name: string; detail?: string; /** A club still in review: its sessions stay drafts until the team approves it. */ inReview?: boolean; }
export interface EditorValues {
  communitySlug?: string;
  title: string; description: string; date: string; startTime: string; endTime: string;
  venueSlug: string; capacity: number; price: string; status: "draft" | "published" | "cancelled";
  level?: string; distance?: string; pace?: string; routeOverview?: string; whatToBring?: string[];
  /** Sign-ups stay open until the end, and the check-in desk can register walk-ins. */
  lateSignup?: boolean;
  /** Close sign-ups and gift claims at this time (ISO). */
  bookingClosesAt?: string;
  /** The banner at the top of the session page: an uploaded /media path, or one the team set. */
  coverImageUrl?: string;
  /** Ticket types, each with its own price. */
  tiers?: TicketTier[];
  /** Shown as "07:00 AM onwards". */
  openEnded?: boolean;
}
interface Props {
  mode: "create" | "edit";
  clubs: EditorOption[];
  venues: EditorOption[];
  initial: EditorValues;
  eventId?: string;
  expectedUpdatedAt?: string;
  confirmedRsvps?: number;
  clubName?: string;
  /** PayU is set up: people pay for tickets online when they book. */
  payOnline?: boolean;
  /** Create mode, prefilled from this session (Duplicate). */
  copiedFrom?: string;
  /** Edit mode: the session's club is still in review, so it cannot be published yet. */
  clubInReview?: boolean;
}

/** "06:30 AM" <-> "06:30" for <input type="time">. */
function to24(value: string): string {
  const match = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(value);
  if (!match) return "";
  const hours = Number(match[1]) % 12 + (match[3] === "PM" ? 12 : 0);
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}
function to12(value: string): string {
  const [h, m] = value.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return "";
  return `${String(h % 12 || 12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** A start time plus four hours, kept within the day: the hidden end of a session with no end time. */
function openEnd(start24: string): string {
  const [h, m] = start24.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return "";
  const minutes = Math.min(h * 60 + m + 240, 23 * 60 + 59);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

interface TierRow { key: number; id?: string; name: string; price: string; description: string }
let tierKey = 0;

const field = "mt-1.5 min-h-11 w-full min-w-0 rounded-lg border border-border-strong bg-surface-elevated px-3 text-base text-white";
const labelClass = "block text-sm font-semibold text-white";
const hint = "mt-1 text-xs text-text-secondary";

export function EventEditor({ mode, clubs, venues, initial, eventId, expectedUpdatedAt, confirmedRsvps = 0, clubName, payOnline = false, copiedFrom, clubInReview = false }: Props) {
  const router = useRouter();
  const initialPricing = parseEventPrice(initial.price);
  // Free-form price text is no longer accepted, so it opens as "Paid" with the amount left to fill in.
  const [values, setValues] = useState({ ...initial, startTime: to24(initial.startTime), endTime: to24(initial.endTime), whatToBring: (initial.whatToBring ?? []).join("\n"), paid: initialPricing.kind !== "free", amount: initialPricing.kind === "paid" ? String(initialPricing.amount / 100) : "", coverImageUrl: initial.coverImageUrl ?? "", bookingClosesAtLocal: isoToIndiaLocal(initial.bookingClosesAt) });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [tiers, setTiers] = useState<TierRow[]>(() => (initial.tiers ?? []).map(tier => ({ key: tierKey++, id: tier.id, name: tier.name, price: String(tier.price), description: tier.description ?? "" })));
  const setTier = (key: number, changes: Partial<TierRow>) => setTiers(rows => rows.map(row => row.key === key ? { ...row, ...changes } : row));
  const [openEnded, setOpenEnded] = useState(initial.openEnded === true);
  const [repeating, setRepeating] = useState(false);
  const [repeatDays, setRepeatDays] = useState<number[]>([]);
  const [repeatWeeks, setRepeatWeeks] = useState(4);
  const batch = mode === "create" && repeating ? repeatDates(values.date, repeatDays, repeatWeeks) : [];
  const dayName = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
  const [uploading, setUploading] = useState(false);
  const [bannerError, setBannerError] = useState("");
  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => setValues(current => ({ ...current, [key]: value }));
  const inReview = mode === "create" ? clubs.find(club => club.slug === values.communitySlug)?.inReview === true : clubInReview;
  // Picking a club in review moves a session set to publish back to draft: it cannot be public yet.
  const chooseClub = (slug: string) => setValues(current => ({ ...current, communitySlug: slug, status: clubs.find(club => club.slug === slug)?.inReview && current.status === "published" ? "draft" : current.status }));
  // Preview only site-hosted images; a banner the team set from elsewhere is described instead.
  const bannerPreview = isMediaPath(values.coverImageUrl) || values.coverImageUrl.startsWith("/images/") ? values.coverImageUrl : "";

  async function uploadBanner(file: File | undefined) {
    if (!file || uploading) return;
    setBannerError("");
    if (file.size > MEDIA_MAX_BYTES) { setBannerError("Images must be 5 MB or smaller."); return; }
    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/organizer/media", { method: "POST", credentials: "include", body: form, cache: "no-store" });
      if (response.status === 401) { router.push(`/login?callbackUrl=${encodeURIComponent(location.pathname)}`); return; }
      const data = await response.json().catch(() => null) as { media?: { path?: string }; error?: string } | null;
      if (!response.ok || !data?.media?.path) throw new Error(data?.error || "The banner could not be uploaded. Try again.");
      set("coverImageUrl", data.media.path);
    } catch (reason) {
      setBannerError(reason instanceof Error ? reason.message : "The banner could not be uploaded.");
    } finally {
      setUploading(false);
    }
  }

  async function submit(form: React.FormEvent) {
    form.preventDefault();
    if (pending || uploading) return;
    const tierList = values.paid ? tiers.map(row => ({ ...(row.id ? { id: row.id } : {}), name: row.name.trim(), price: Number(row.price), ...(row.description.trim() ? { description: row.description.trim() } : {}) })) : [];
    const badTier = tierList.find(tier => tier.name.length < 2 || !Number.isInteger(tier.price) || tier.price < 1 || tier.price > MAX_TICKET_RUPEES);
    if (badTier) { setError(`Ticket type “${badTier.name || "untitled"}”: add a name and a price of ₹1–₹${MAX_TICKET_RUPEES}.`); return; }
    if (mode === "create" && repeating && !batch.length) { setError("Pick the days this session repeats on."); return; }
    if (batch.length > MAX_REPEAT_SESSIONS) { setError(`That makes ${batch.length} sessions. Pick fewer days or weeks: up to ${MAX_REPEAT_SESSIONS} at a time.`); return; }
    const cheapest = tierList.length ? Math.min(...tierList.map(tier => tier.price)) : Number(values.amount);
    setPending(true); setError("");
    const event = {
      ...(mode === "create" ? { communitySlug: values.communitySlug } : {}),
      title: values.title, description: values.description, date: values.date,
      startTime: to12(values.startTime), endTime: to12(openEnded ? openEnd(values.startTime) : values.endTime), openEnded,
      venueSlug: values.venueSlug, capacity: Number(values.capacity), price: values.paid ? paidPrice(cheapest) : "FREE", status: values.status, tiers: tierList,
      level: values.level || undefined, distance: values.distance || undefined, pace: values.pace || undefined, routeOverview: values.routeOverview || undefined,
      whatToBring: values.whatToBring.split("\n").map(line => line.trim()).filter(Boolean),
      lateSignup: values.lateSignup === true,
      bookingClosesAt: indiaLocalToIso(values.bookingClosesAtLocal) ?? "",
      // On edit, only a changed banner is sent ("" removes it), so one the team set is left alone.
      // A new session sends any banner, including one copied from the session it duplicates.
      ...((mode === "create" ? values.coverImageUrl : values.coverImageUrl !== (initial.coverImageUrl ?? "")) ? { coverImageUrl: values.coverImageUrl } : {}),
    };
    try {
      const response = await fetch(mode === "create" ? "/api/organizer/events" : `/api/organizer/events/${encodeURIComponent(eventId ?? "")}`, {
        method: mode === "create" ? "POST" : "PATCH", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "create" ? { event, ...(repeating ? { repeat: { days: repeatDays, weeks: repeatWeeks } } : {}) } : { event, expectedUpdatedAt }),
      });
      if (response.status === 401) { router.push(`/login?callbackUrl=${encodeURIComponent(location.pathname)}`); return; }
      const data = await response.json().catch(() => null) as { id?: string; error?: string; failedDates?: string[] } | null;
      if (!response.ok || !data?.id) throw new Error(data?.error || "The event could not be saved. Try again.");
      if (data.failedDates?.length) window.alert(`These dates could not be saved, so add them again: ${data.failedDates.map(dayName).join(", ")}.`);
      if (repeating) { router.push("/organizer"); router.refresh(); return; }
      router.push(`/organizer/events/${encodeURIComponent(data.id)}`);
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The event could not be saved.");
      setPending(false);
    }
  }

  return <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
    <Link href={eventId ? `/organizer/events/${encodeURIComponent(eventId)}` : "/organizer"} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-text-secondary hover:text-white"><ArrowLeft size={16} aria-hidden="true" />{eventId ? "Back to session" : "All sessions"}</Link>
    <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">{mode === "create" ? (copiedFrom ? "Duplicate session" : "New session") : "Edit session"}</h1>
    <p className="mt-2 text-sm text-text-secondary">{mode === "create" ? `${copiedFrom ? `Copied from “${copiedFrom}”. Pick the new date and check the details. ` : ""}You’ll be the organizer for this session, so you can scan people in on the day.` : `${clubName ?? "Club"} · ${confirmedRsvps} confirmed RSVP${confirmedRsvps === 1 ? "" : "s"}. People who RSVP’d keep their spot when you change details.`}</p>

    <form onSubmit={submit} className="mt-6 space-y-6">
      <fieldset className="space-y-4 rounded-xl border border-border-subtle bg-surface p-4 sm:p-6" disabled={pending}>
        <legend className="px-1 text-sm font-bold uppercase tracking-widest text-velocity">Basics</legend>
        {mode === "create" && <label className={labelClass}>Club<select required value={values.communitySlug ?? ""} onChange={change => chooseClub(change.target.value)} className={field}><option value="" disabled>Choose a club</option>{clubs.map(club => <option key={club.slug} value={club.slug}>{club.name}{club.inReview ? " (in review)" : ""}</option>)}</select></label>}
        <label className={labelClass}>Title<input required minLength={2} maxLength={200} value={values.title} onChange={change => set("title", change.target.value)} className={field} placeholder="Sunday sunrise 5K" /></label>
        <label className={labelClass}>Description<textarea required minLength={20} maxLength={12000} rows={5} value={values.description} onChange={change => set("description", change.target.value)} className={`${field} py-2`} placeholder="Who it’s for, where to meet, what to expect." /><span className={hint}>At least 20 characters. Plain text only.</span></label>
      </fieldset>

      <fieldset className="space-y-3 rounded-xl border border-border-subtle bg-surface p-4 sm:p-6" disabled={pending || uploading} aria-describedby="banner-hint">
        <legend className="px-1 text-sm font-bold uppercase tracking-widest text-velocity">Banner <span className="font-normal normal-case tracking-normal text-text-secondary">(optional)</span></legend>
        <div className="relative aspect-video overflow-hidden rounded-lg border border-dashed border-border-strong bg-surface-elevated">
          {bannerPreview
            // eslint-disable-next-line @next/next/no-img-element -- preview of the uploaded file, no optimization needed
            ? <img src={bannerPreview} alt="Banner preview" className="h-full w-full object-cover" />
            : <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-sm text-text-secondary"><ImagePlus size={28} aria-hidden="true" />{values.coverImageUrl ? "Banner set by the NOIDA.FIT team" : "No banner yet. Without one, the session shows a stock photo for its activity."}</div>}
          {uploading && <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/60 text-sm font-semibold text-white" role="status"><LoaderCircle size={18} className="animate-spin" aria-hidden="true" />Uploading…</div>}
        </div>
        <div className="flex flex-wrap gap-2">
          <label className={`button-secondary cursor-pointer focus-within:ring-2 focus-within:ring-velocity ${pending || uploading ? "pointer-events-none opacity-60" : ""}`}>
            <input type="file" accept={MEDIA_ACCEPT} className="sr-only" onChange={change => { const file = change.target.files?.[0]; change.target.value = ""; void uploadBanner(file); }} />
            {values.coverImageUrl ? "Replace banner" : "Upload banner"}
          </label>
          {values.coverImageUrl && <button type="button" onClick={() => { set("coverImageUrl", ""); setBannerError(""); }} className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold text-text-secondary hover:text-white">Remove</button>}
        </div>
        <p id="banner-hint" className={hint}>A wide photo, about 16:9 (for example 1600 × 900), shown at the top of the session page and on its card. Keep key text near the middle: the menu sits over the top edge, and wide screens trim the top and bottom. JPEG, PNG, WebP, GIF or AVIF, up to 5 MB.</p>
        {bannerError && <p className="rounded-lg border border-rose-400/60 bg-rose-400/10 p-3 text-sm text-rose-200" role="alert">{bannerError}</p>}
      </fieldset>

      <fieldset className="space-y-4 rounded-xl border border-border-subtle bg-surface p-4 sm:p-6" disabled={pending}>
        <legend className="px-1 text-sm font-bold uppercase tracking-widest text-velocity">When and where</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className={labelClass}>Date<input type="date" required value={values.date} onChange={change => set("date", change.target.value)} className={field} /></label>
          <label className={labelClass}>Starts<input type="time" required value={values.startTime} onChange={change => set("startTime", change.target.value)} className={field} /></label>
          {openEnded ? <div className={labelClass}>Ends<p className={`${field} flex items-center text-text-secondary`}>Onwards</p></div>
            : <label className={labelClass}>Ends<input type="time" required value={values.endTime} onChange={change => set("endTime", change.target.value)} className={field} /></label>}
        </div>
        <label className="flex items-center gap-3 text-sm font-semibold text-white"><input type="checkbox" checked={openEnded} onChange={change => setOpenEnded(change.target.checked)} className="size-5 accent-velocity" />No end time</label>
        <p className={hint}>Times are India time (IST). Check-in opens 90 minutes before the start.</p>
        {mode === "create" && <div className="space-y-4 rounded-lg border border-border-subtle p-3">
          <label className="flex items-center gap-3 text-sm font-semibold text-white"><input type="checkbox" checked={repeating} onChange={change => { setRepeating(change.target.checked); const day = new Date(`${values.date}T00:00:00Z`).getUTCDay(); if (change.target.checked && !repeatDays.length && Number.isInteger(day)) setRepeatDays([day]); }} className="size-5 accent-velocity" />Repeat every week</label>
          {repeating && <>
            <div role="group" aria-label="Days" className="grid grid-cols-7 gap-1.5">{[1, 2, 3, 4, 5, 6, 0].map(day => { const on = repeatDays.includes(day); return <button key={day} type="button" aria-pressed={on} onClick={() => setRepeatDays(days => on ? days.filter(item => item !== day) : [...days, day])} className={`min-h-11 rounded-lg border text-xs font-semibold ${on ? "border-velocity bg-velocity text-black" : "border-border-strong text-white"}`}>{WEEKDAYS[day]}</button>; })}</div>
            <label className={labelClass}>For how many weeks<select value={repeatWeeks} onChange={change => setRepeatWeeks(Number(change.target.value))} className={field}>{Array.from({ length: MAX_REPEAT_WEEKS }, (_, index) => index + 1).map(weeks => <option key={weeks} value={weeks}>{weeks} {weeks === 1 ? "week" : "weeks"}</option>)}</select></label>
            <p className={hint} role="status">{batch.length ? `${batch.length} session${batch.length === 1 ? "" : "s"}, ${dayName(batch[0])} to ${dayName(batch[batch.length - 1])}. Each is booked and managed on its own.` : "Pick at least one day."}</p>
          </>}
        </div>}
        <label className={labelClass}>Venue<select required value={values.venueSlug} onChange={change => set("venueSlug", change.target.value)} className={field}><option value="" disabled>Choose a venue</option>{venues.map(place => <option key={place.slug} value={place.slug}>{place.name}{place.detail ? ` · ${place.detail}` : ""}</option>)}</select><span className={hint}>Missing a venue? Ask the NOIDA.FIT team to add it.</span></label>
      </fieldset>

      <fieldset className="space-y-4 rounded-xl border border-border-subtle bg-surface p-4 sm:p-6" disabled={pending}>
        <legend className="px-1 text-sm font-bold uppercase tracking-widest text-velocity">Spots and details</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>Spots available<input type="number" required min={Math.max(1, confirmedRsvps)} max={100000} value={values.capacity} onChange={change => set("capacity", Number(change.target.value))} className={field} />{confirmedRsvps > 0 && <span className={hint}>Can’t go below the {confirmedRsvps} people already going.</span>}</label>
          <div>
            <label className={labelClass}>Price<select value={values.paid ? "paid" : "free"} onChange={change => set("paid", change.target.value === "paid")} className={field}><option value="free">Free</option><option value="paid">Paid ticket</option></select></label>
            {values.paid && !tiers.length && <label className={`${labelClass} mt-3`}>Ticket price (₹)<input type="number" inputMode="numeric" required min={1} max={MAX_TICKET_RUPEES} step={1} value={values.amount} onChange={change => set("amount", change.target.value)} className={field} placeholder="199" /><span className={hint}>{initialPricing.kind === "info" ? `Was “${initial.price}”. Set an amount, or choose Free. ` : ""}Per person. {payOnline ? "People pay online through PayU when they book; a spot only counts once its payment goes through." : "Tickets go on sale once online payment is switched on; until then nobody can book this session."} People who already have a ticket keep the price they booked at.</span></label>}
          </div>
          {values.paid && <div className="space-y-3 sm:col-span-2">
            <p className={labelClass}>Ticket types</p>
            {tiers.map(row => <div key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-lg border border-border-strong p-3 sm:grid-cols-[minmax(0,1fr)_120px_auto]">
              <input aria-label="Ticket type name" required maxLength={60} value={row.name} onChange={change => setTier(row.key, { name: change.target.value })} className={`${field} col-span-2 mt-0 sm:col-span-1`} placeholder="General" />
              <input aria-label="Price (₹)" type="number" inputMode="numeric" required min={1} max={MAX_TICKET_RUPEES} step={1} value={row.price} onChange={change => setTier(row.key, { price: change.target.value })} className={`${field} mt-0`} placeholder="₹" />
              <button type="button" aria-label={`Remove ${row.name || "ticket type"}`} onClick={() => setTiers(rows => rows.filter(item => item.key !== row.key))} className="inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-text-secondary hover:text-rose-200"><Trash2 size={16} aria-hidden="true" /></button>
              <input aria-label="What it includes" maxLength={200} value={row.description} onChange={change => setTier(row.key, { description: change.target.value })} className={`${field} col-span-2 mt-0 sm:col-span-3`} placeholder="What it includes (optional)" />
            </div>)}
            {tiers.length < MAX_TICKET_TIERS && <button type="button" onClick={() => setTiers(rows => [...rows, ...(rows.length ? [] : [{ key: tierKey++, name: "General", price: values.amount, description: "" }]), { key: tierKey++, name: "", price: "", description: "" }])} className="button-secondary inline-flex items-center gap-2"><Plus size={16} aria-hidden="true" />Add a ticket type</button>}
          </div>}
          <label className="flex items-start gap-3 rounded-lg border border-border-subtle p-3 text-sm sm:col-span-2">
            <input type="checkbox" checked={values.lateSignup === true} onChange={change => set("lateSignup", change.target.checked)} className="mt-0.5 size-5 shrink-0 accent-velocity" />
            <span><span className="font-semibold text-white">Allow sign-ups after the start</span><span className={`${hint} block`}>People can still book until the session ends. At the check-in desk, scanning someone who hasn’t signed up offers to register them{values.paid ? " once you’ve collected the ticket price" : ""} and check them in.</span></span>
          </label>
          <label className={`${labelClass} sm:col-span-2`}>Close sign-ups at <span className="font-normal text-text-secondary">(optional)</span>
            <span className="mt-1 flex gap-2"><input type="datetime-local" value={values.bookingClosesAtLocal} onChange={change => set("bookingClosesAtLocal", change.target.value)} className={field} />
              {values.bookingClosesAtLocal && <button type="button" onClick={() => set("bookingClosesAtLocal", "")} className="shrink-0 rounded-lg border border-border-strong px-3 text-xs font-semibold text-white">Clear</button>}</span>
            <span className={hint}>India time. From then, nobody can book a spot or claim a gift link for this session. Empty: sign-ups close {values.lateSignup ? "when the session ends" : "when it starts"}. The check-in desk can still register walk-ins if sign-ups after the start are allowed.</span>
          </label>
          <label className={labelClass}>Level <span className="font-normal text-text-secondary">(optional)</span><input maxLength={100} value={values.level ?? ""} onChange={change => set("level", change.target.value)} className={field} placeholder="All levels" /></label>
          <label className={labelClass}>Distance <span className="font-normal text-text-secondary">(optional)</span><input maxLength={100} value={values.distance ?? ""} onChange={change => set("distance", change.target.value)} className={field} placeholder="5 km" /></label>
        </div>
        <label className={labelClass}>Pace <span className="font-normal text-text-secondary">(optional)</span><input maxLength={200} value={values.pace ?? ""} onChange={change => set("pace", change.target.value)} className={field} placeholder="Conversational, 6:30–7:00 /km" /></label>
        <label className={labelClass}>Route or plan <span className="font-normal text-text-secondary">(optional)</span><textarea maxLength={2000} rows={3} value={values.routeOverview ?? ""} onChange={change => set("routeOverview", change.target.value)} className={`${field} py-2`} /></label>
        <label className={labelClass}>What to bring <span className="font-normal text-text-secondary">(one per line)</span><textarea rows={3} value={values.whatToBring} onChange={change => set("whatToBring", change.target.value)} className={`${field} py-2`} placeholder={"Water bottle\nRunning shoes"} /></label>
      </fieldset>

      <fieldset className="rounded-xl border border-border-subtle bg-surface p-4 sm:p-6" disabled={pending}>
        <legend className="px-1 text-sm font-bold uppercase tracking-widest text-velocity">Visibility</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {([["draft", "Draft", "Only you can see it."], ["published", "Published", "Listed publicly; people can RSVP."], ...(mode === "edit" ? [["cancelled", "Cancelled", "Shown as cancelled; RSVPs stop."]] : [])] as [EditorValues["status"], string, string][]).map(([value, label, description]) =>
            <label key={value} className={`flex gap-3 rounded-lg border p-3 ${inReview && value === "published" ? "cursor-not-allowed opacity-50" : "cursor-pointer"} ${values.status === value ? "border-velocity bg-velocity/10" : "border-border-strong"}`}>
              <input type="radio" name="status" value={value} checked={values.status === value} disabled={inReview && value === "published"} onChange={() => set("status", value)} className="mt-1 accent-[var(--accent-velocity)]" />
              <span><span className="block text-sm font-semibold text-white">{label}</span><span className="block text-xs text-text-secondary">{description}</span></span>
            </label>)}
        </div>
        {inReview && <p className={`${hint} mt-3`}>Your club is still being reviewed by the NOIDA.FIT team. Save this session as a draft; you can publish it once the club is approved.</p>}
      </fieldset>

      {error && <p className="rounded-lg border border-rose-400/60 bg-rose-400/10 p-3 text-sm text-rose-200" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={pending || uploading} className="button-primary inline-flex min-h-11 items-center gap-2 px-5">{pending && <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />}{mode === "create" ? (batch.length > 1 ? `Create ${batch.length} sessions` : "Create session") : "Save changes"}</button>
        <Link href={eventId ? `/organizer/events/${encodeURIComponent(eventId)}` : "/organizer"} className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold text-text-secondary hover:text-white">Cancel</Link>
      </div>
    </form>
  </div>;
}
