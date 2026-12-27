"use client";

import { useState } from "react";
import { formatInr } from "@/lib/pricing";
import { BBQ_PRICE, CATEGORIES, categoryById, entryProblem, MAX_BBQ_PER_ENTRY, needsGuardian, playerSchema, quote, TOURNAMENT, type EntryFees, type Gender, type Player, type RegistrationEntry, type RegistrationInput } from "@/lib/tournament/winter-rally";
import { openGateway, send } from "./gateway";

interface PlayerDraft { name: string; phone: string; dob: string; gender: Gender | ""; rating: string }
interface EntryDraft { partner: PlayerDraft; bbqVeg: number; bbqNonVeg: number }
const blank = (name = ""): PlayerDraft => ({ name, phone: "", dob: "", gender: "", rating: "" });

/** The player as the server takes it, or null while something is missing or invalid. */
function toPlayer(draft: PlayerDraft): Player | null {
  const parsed = playerSchema.safeParse({ ...draft, rating: draft.rating.trim() ? Number(draft.rating) : null });
  return parsed.success ? parsed.data : null;
}

/** Phone photos are often over the upload limit: redraw at a readable size. This also drops the photo's location data. */
async function shrink(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error("This photo can’t be read. Use a JPEG or PNG, or take a new photo."); });
  const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .85));
  if (!blob) throw new Error("This photo can’t be read. Try another one.");
  return blob;
}

function PlayerFields({ value, onChange }: { value: PlayerDraft; onChange: (value: PlayerDraft) => void }) {
  const set = (change: Partial<PlayerDraft>) => onChange({ ...value, ...change });
  return <div className="wr-fields">
    <label className="wr-field">Full name, as on the ID<input required minLength={2} maxLength={60} value={value.name} onChange={event => set({ name: event.target.value })} /></label>
    <label className="wr-field">Mobile number<input required type="tel" inputMode="tel" minLength={10} maxLength={16} value={value.phone} onChange={event => set({ phone: event.target.value })} /></label>
    <label className="wr-field">Date of birth<input required type="date" min="1920-01-01" max="2026-12-31" value={value.dob} onChange={event => set({ dob: event.target.value })} /></label>
    <label className="wr-field">Gender<select required value={value.gender} onChange={event => set({ gender: event.target.value as Gender })}><option value="" disabled>Choose</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></label>
    <label className="wr-field">DUPR doubles rating<input type="number" inputMode="decimal" min={1} max={8} step={.001} value={value.rating} onChange={event => set({ rating: event.target.value })} /><small>Leave empty if there’s no rating yet. The venue checks it.</small></label>
  </div>;
}

export function RegistrationForm({ name, fees }: { name: string; fees: EntryFees }) {
  const [lead, setLead] = useState(() => blank(name));
  const [entries, setEntries] = useState<Record<string, EntryDraft>>({});
  const [guardian, setGuardian] = useState({ name: "", phone: "" });
  const [photo, setPhoto] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const leadPlayer = toPlayer(lead);
  const chosen = CATEGORIES.filter(category => entries[category.id]);
  const built: RegistrationEntry[] = chosen.map(category => {
    const { partner: draft, bbqVeg, bbqNonVeg } = entries[category.id];
    const partner = category.format === "doubles" ? toPlayer(draft) : null;
    return { category: category.id, bbqVeg, bbqNonVeg, ...(partner ? { partner } : {}) };
  });
  const price = quote(built, fees);
  const guarded = leadPlayer ? needsGuardian(leadPlayer, built) : false;
  /** Only shown once both players are filled in, so nobody is told off mid-typing. */
  const problemOf = (entry: RegistrationEntry) => {
    const category = categoryById(entry.category)!;
    return leadPlayer && (category.format === "singles" || entry.partner) ? entryProblem(category, leadPlayer, entry.partner) : null;
  };
  const edit = (id: string, change: Partial<EntryDraft>) => setEntries(current => ({ ...current, [id]: { ...current[id], ...change } }));
  function toggle(id: string, on: boolean) {
    setEntries(current => {
      const next = { ...current };
      if (on) next[id] = { partner: blank(), bbqVeg: 0, bbqNonVeg: 0 }; else delete next[id];
      return next;
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!leadPlayer) return setError("Check the player’s name, mobile number, date of birth and rating.");
    if (!built.length) return setError("Choose at least one category.");
    const unfinished = built.find(entry => categoryById(entry.category)!.format === "doubles" && !entry.partner);
    if (unfinished) return setError(`Check your partner’s details for ${categoryById(unfinished.category)!.name}.`);
    const problem = built.map(problemOf).find(Boolean);
    if (problem) return setError(problem);
    if (!photo) return setError("Add a photo of the player’s ID.");
    if (!price) return setError("Prices aren’t available yet.");
    setPending(true);
    try {
      const body = new FormData();
      const data: RegistrationInput = { lead: leadPlayer, entries: built, ...(guarded ? { guardian } : {}), amount: price.total, consent: true };
      body.set("data", JSON.stringify(data));
      body.set("id", await shrink(photo), "id.jpg");
      openGateway(await send("/api/tournament/register", { body }));
    } catch (failure) { setError((failure as Error).message); setPending(false); }
  }

  return <form className="wr-form" onSubmit={submit}>
    <fieldset><legend>Player</legend><PlayerFields value={lead} onChange={setLead} /></fieldset>

    <fieldset><legend>Categories</legend>
      {([1, 2] as const).map(day => <div key={day}><h3>{day === 1 ? "Saturday 9 January" : "Sunday 10 January"}</h3>
        {CATEGORIES.filter(category => category.day === day).map(category => {
          const draft = entries[category.id];
          const entry = built.find(item => item.category === category.id);
          const problem = entry && problemOf(entry);
          return <div key={category.id}>
            <label className="wr-check"><input type="checkbox" checked={Boolean(draft)} onChange={event => toggle(category.id, event.target.checked)} /><span>{category.group} {category.name}{fees[category.format] ? `, ${formatInr(fees[category.format]!)}` : ""}<span>{category.rule}</span></span></label>
            {draft && <div className="wr-entry">
              {category.format === "doubles" && <><h3 style={{ marginTop: 0 }}>Your partner</h3><PlayerFields value={draft.partner} onChange={partner => edit(category.id, { partner })} /></>}
              <h3>Unlimited BBQ, {formatInr(BBQ_PRICE)} per person</h3>
              <div className="wr-fields">{(["bbqVeg", "bbqNonVeg"] as const).map(kind => <label key={kind} className="wr-field">{kind === "bbqVeg" ? "Veg" : "Non-veg"}<select value={draft[kind]} onChange={event => edit(category.id, { [kind]: Number(event.target.value) })}>{Array.from({ length: MAX_BBQ_PER_ENTRY + 1 }, (_, count) => <option key={count} value={count}>{count === 0 ? "None" : count === 1 ? "1 person" : `${count} people`}</option>)}</select></label>)}</div>
              {problem && <p className="wr-problem" role="alert">{problem}</p>}
            </div>}
          </div>;
        })}</div>)}
    </fieldset>

    {guarded && <fieldset><legend>Parent or guardian</legend><p className="wr-hint" style={{ margin: "0 0 14px" }}>Needed because a player is under 18.</p><div className="wr-fields">
      <label className="wr-field">Full name<input required minLength={2} maxLength={60} value={guardian.name} onChange={event => setGuardian({ ...guardian, name: event.target.value })} /></label>
      <label className="wr-field">Mobile number<input required type="tel" inputMode="tel" minLength={10} maxLength={16} value={guardian.phone} onChange={event => setGuardian({ ...guardian, phone: event.target.value })} /></label>
    </div></fieldset>}

    <fieldset><legend>Photo ID</legend>
      <label className="wr-field">Photo of the player’s ID<input required type="file" accept="image/*" onChange={event => setPhoto(event.target.files?.[0] ?? null)} /></label>
      <p className="wr-hint">Any photo ID showing name and date of birth; a school ID is fine for juniors. If you use Aadhaar, cover the first 8 digits. Only tournament admins can open it, and we delete it after 17 January 2027. Partners show their ID at the venue.</p>
    </fieldset>

    {price && built.length > 0 && <div className="wr-total" aria-live="polite">
      <div><span>Entry fees</span><span>{formatInr(price.entryFees)}</span></div>
      {price.discount > 0 && <div><span>{price.discountPercent}% off entry fees</span><span>−{formatInr(price.discount)}</span></div>}
      {price.bbqPlates > 0 && <div><span>BBQ × {price.bbqPlates}</span><span>{formatInr(price.bbq)}</span></div>}
      <div className="wr-sum"><span>Total</span><span>{formatInr(price.total)}</span></div>
    </div>}

    <div>
      <label className="wr-check"><input type="checkbox" required checked={consent} onChange={event => setConsent(event.target.checked)} /><span>I agree to {TOURNAMENT.venue} and noida.fit using these details and this ID to check eligibility and run the tournament. My partners agreed to me sharing their details{guarded ? ", and I am, or have permission from, the parent or guardian named above" : ""}.<span>See our <a href="/privacy" target="_blank" className="underline">Privacy Policy</a> and <a href="/refund-policy" target="_blank" className="underline">refund policy</a>.</span></span></label>
      {error && <p className="wr-problem" role="alert">{error}</p>}
      <button className="wr-button" disabled={pending}>{pending ? "Saving your registration…" : price && built.length ? `Pay ${formatInr(price.total)}` : "Continue to payment"}</button>
    </div>
  </form>;
}
