"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, X } from "lucide-react";
import { formatInr } from "@/lib/pricing";
import { BBQ_PRICE, CATEGORIES, categoryById, entryProblem, leadProblem, leadSoFar, MAX_BBQ_PER_ENTRY, needsGuardian, playerSchema, quote, TOURNAMENT, TOURNAMENT_PATH, type Category, type CodeTerms, type EntryFees, type Gender, type Player, type RegistrationEntry, type RegistrationInput } from "@/lib/tournament/winter-rally";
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

/** `own`: the member's own details, which the phone may fill in. */
function PlayerFields({ value, onChange, own = false }: { value: PlayerDraft; onChange: (value: PlayerDraft) => void; own?: boolean }) {
  const set = (change: Partial<PlayerDraft>) => onChange({ ...value, ...change });
  return <div className="wr-fields">
    <label className="wr-field">Full name, as on the ID<input required minLength={2} maxLength={60} autoComplete={own ? "name" : "off"} autoCapitalize="words" value={value.name} onChange={event => set({ name: event.target.value })} /></label>
    <label className="wr-field">Mobile number<input required type="tel" inputMode="tel" minLength={10} maxLength={16} autoComplete={own ? "tel-national" : "off"} value={value.phone} onChange={event => set({ phone: event.target.value })} /></label>
    <label className="wr-field wr-half">Date of birth<input required type="date" min="1920-01-01" max="2026-12-31" value={value.dob} onChange={event => set({ dob: event.target.value })} /></label>
    <label className="wr-field wr-half">Gender<select required value={value.gender} onChange={event => set({ gender: event.target.value as Gender })}><option value="" disabled>Choose</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></label>
    <label className="wr-field">DUPR doubles rating<input type="number" inputMode="decimal" min={1} max={8} step={.001} value={value.rating} onChange={event => set({ rating: event.target.value })} /><small>Leave empty if there’s no rating yet. The venue checks it.</small></label>
  </div>;
}

const TOURNAMENT_DAY = { 1: "Saturday 9 January", 2: "Sunday 10 January" } as const;
const DAYS = [{ day: 1, short: "Sat 9 Jan", title: "Age divisions" }, { day: 2, short: "Sun 10 Jan", title: "Open + DUPR" }] as const;

/** Pick categories: one day at a time, and only those the player can enter once their details are in. */
function CategoryPicker({ lead, chosen, fees, onToggle }: { lead: PlayerDraft; chosen: ReadonlySet<string>; fees: EntryFees; onToggle: (id: string, on: boolean) => void }) {
  const [day, setDay] = useState<1 | 2>(1);
  const [showAll, setShowAll] = useState(false);
  const known = leadSoFar(lead);
  const ready = Boolean(known.dob && known.gender);
  const today = CATEGORIES.filter(category => category.day === day);
  const fits = (category: Category) => !leadProblem(category, known);
  const hidden = today.filter(category => !fits(category) && !chosen.has(category.id));
  const shown = showAll ? today : today.filter(category => !hidden.includes(category));
  const groups = [...new Set(shown.map(category => category.group))];
  const count = chosen.size;
  const nudge = count === 1 ? "Add one more category for 10% off your entry fees." : count === 2 ? "10% off entry fees. Add one more for 20% off." : count > 2 ? "20% off your entry fees." : null;

  return <fieldset><legend>Choose your categories</legend>
    <p className="wr-hint" style={{ margin: "0 0 16px" }}>Singles {formatInr(fees.singles ?? 0)}, doubles {formatInr(fees.doubles ?? 0)} per team. {ready ? "Pick as many as you like." : "Fill in the date of birth and gender above to see only the ones that fit."}</p>
    <div className="wr-tabs" role="group" aria-label="Day">{DAYS.map(item => {
      const picked = CATEGORIES.filter(category => category.day === item.day && chosen.has(category.id)).length;
      const open = CATEGORIES.filter(category => category.day === item.day && fits(category)).length;
      return <button key={item.day} type="button" aria-pressed={day === item.day} onClick={() => { setDay(item.day); setShowAll(false); }}><strong>{item.short}</strong><span>{item.title}</span><span>{picked ? `${picked} chosen` : ready ? `${open} fit` : `${open} categories`}</span></button>;
    })}</div>
    <div key={day} className="wr-groups">
      {groups.map(group => {
        const list = shown.filter(category => category.group === group);
        // Day 1's rule is in the group's name; Day 2's categories each have their own.
        return <div key={group} className="wr-group"><h3>{group}</h3>{list[0].minCombinedAge && <p className="wr-hint" style={{ margin: "-4px 0 10px" }}>You and your partner’s ages add up to {list[0].minCombinedAge} or more.</p>}<div className="wr-chips" data-rules={day === 2 || undefined}>{list.map(category => {
          const on = chosen.has(category.id), problem = leadProblem(category, known);
          return <label key={category.id} className="wr-chip" data-off={problem && !on ? "" : undefined}>
            <input type="checkbox" checked={on} disabled={Boolean(problem) && !on} onChange={event => onToggle(category.id, event.target.checked)} />
            <span className="wr-tick" aria-hidden="true">{on && <Check size={16} strokeWidth={3.5} />}</span>
            <span>{category.name}{(day === 2 || problem) && <small>{problem ?? category.rule}</small>}</span>
          </label>;
        })}</div></div>;
      })}
      {!groups.length && <p>No categories on this day fit this player.</p>}
    </div>
    {(hidden.length > 0 || showAll) && <button type="button" className="wr-link" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Show only the ones that fit" : `Show ${hidden.length} more that ${hidden.length === 1 ? "doesn’t" : "don’t"} fit`}</button>}
    {nudge && <p className="wr-nudge" role="status">{nudge}</p>}
  </fieldset>;
}

export function RegistrationForm({ name, fees, codes }: { name: string; fees: EntryFees; /** The event takes discount codes. */ codes: boolean }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [coupon, setCoupon] = useState<(CodeTerms & { code: string; label: string }) | null>(null);
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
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
  const price = quote(built, fees, coupon);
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

  async function applyCode() {
    if (!code.trim() || checking) return;
    setChecking(true); setCodeError(null);
    try { setCoupon(await send("/api/tournament/coupon", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) }) as CodeTerms & { code: string; label: string }); }
    catch (problem) { setCodeError((problem as Error).message); }
    setChecking(false);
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
      const data: RegistrationInput = { lead: leadPlayer, entries: built, ...(guarded ? { guardian } : {}), ...(coupon ? { coupon: coupon.code } : {}), amount: price.total, consent: true };
      body.set("data", JSON.stringify(data));
      body.set("id", await shrink(photo), "id.jpg");
      const result = await send("/api/tournament/register", { body });
      if ((result as { free?: boolean } | null)?.free) { router.push(`${TOURNAMENT_PATH}?payment=registered`); router.refresh(); window.scrollTo({ top: 0 }); return; }
      openGateway(result);
    } catch (failure) { setError((failure as Error).message); setPending(false); }
  }

  return <form className="wr-form" onSubmit={submit}>
    <fieldset><legend>Player</legend><PlayerFields own value={lead} onChange={setLead} /></fieldset>

    <CategoryPicker lead={lead} chosen={new Set(chosen.map(category => category.id))} fees={fees} onToggle={toggle} />

    {chosen.length > 0 && <section className="wr-entries" aria-labelledby="entries"><h3 id="entries">Your {chosen.length === 1 ? "entry" : `${chosen.length} entries`}</h3>
      {chosen.map(category => {
        const draft = entries[category.id];
        const problem = problemOf(built.find(item => item.category === category.id)!);
        // Partners already filled in for another category, each once.
        const others = chosen.filter(other => other.id !== category.id && other.format === "doubles").map(other => entries[other.id].partner)
          .filter((partner, index, list) => toPlayer(partner) && list.findIndex(item => item.name === partner.name && item.phone === partner.phone) === index);
        const empty = !draft.partner.name && !draft.partner.phone;
        return <div key={category.id} className="wr-entry">
          <div className="wr-entry-head"><div><h4>{category.group} {category.name}</h4><p>{TOURNAMENT_DAY[category.day]}, {formatInr(fees[category.format] ?? 0)}. {category.rule}.</p></div>
            <button type="button" className="wr-remove" aria-label={`Remove ${category.group} ${category.name}`} onClick={() => toggle(category.id, false)}><X size={20} aria-hidden="true" /></button></div>
          {category.format === "doubles" && <><h5>Partner</h5>
            {empty && others.length > 0 && <div className="wr-reuse">{others.map(partner => <button key={`${partner.name}${partner.phone}`} type="button" onClick={() => edit(category.id, { partner: { ...partner } })}>Play with {partner.name.trim()} again</button>)}</div>}
            <PlayerFields value={draft.partner} onChange={partner => edit(category.id, { partner })} /></>}
          <h5>Unlimited BBQ (optional), {formatInr(BBQ_PRICE)} per person</h5>
          <div className="wr-fields">{(["bbqVeg", "bbqNonVeg"] as const).map(kind => <label key={kind} className="wr-field wr-half">{kind === "bbqVeg" ? "Veg" : "Non-veg"}<select value={draft[kind]} onChange={event => edit(category.id, { [kind]: Number(event.target.value) })}>{Array.from({ length: MAX_BBQ_PER_ENTRY + 1 }, (_, count) => <option key={count} value={count}>{count === 0 ? "None" : count === 1 ? "1 person" : `${count} people`}</option>)}</select></label>)}</div>
          {problem && <p className="wr-problem" role="alert">{problem}</p>}
        </div>;
      })}
    </section>}

    {guarded && <fieldset><legend>Parent or guardian</legend><p className="wr-hint" style={{ margin: "0 0 14px" }}>Needed because a player is under 18.</p><div className="wr-fields">
      <label className="wr-field">Full name<input required minLength={2} maxLength={60} value={guardian.name} onChange={event => setGuardian({ ...guardian, name: event.target.value })} /></label>
      <label className="wr-field">Mobile number<input required type="tel" inputMode="tel" minLength={10} maxLength={16} value={guardian.phone} onChange={event => setGuardian({ ...guardian, phone: event.target.value })} /></label>
    </div></fieldset>}

    <fieldset><legend>Photo ID</legend>
      <label className="wr-photo" data-done={photo ? "" : undefined}><input required type="file" accept="image/*" aria-label="Photo of the player’s ID" onChange={event => setPhoto(event.target.files?.[0] ?? null)} />{photo ? <Check size={24} aria-hidden="true" /> : <Camera size={24} aria-hidden="true" />}<span><strong>{photo ? "ID photo added" : "Add a photo of the player’s ID"}</strong><small>{photo ? photo.name : "Take one now or choose from your phone"}</small></span>{photo && <b>Change</b>}</label>
      <p className="wr-hint">Any photo ID showing name and date of birth; a school ID is fine for juniors. If you use Aadhaar, cover the first 8 digits. Only tournament admins can open it, and we delete it after 17 January 2027. Partners show their ID at the venue.</p>
    </fieldset>

    {codes && built.length > 0 && <div>
      {coupon ? <p className="wr-actions"><strong>{coupon.code}: {coupon.label} entry fees</strong><button type="button" className="wr-link" onClick={() => { setCoupon(null); setCode(""); }}>Remove code</button></p>
        : <div className="wr-code"><label className="wr-field">Discount code (optional)<input value={code} maxLength={40} autoCapitalize="characters" autoComplete="off" onChange={event => setCode(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void applyCode(); } }} /></label><button type="button" disabled={checking} onClick={applyCode}>{checking ? "Checking…" : "Apply"}</button></div>}
      {codeError && <p className="wr-problem" role="alert">{codeError}</p>}
    </div>}

    {price && built.length > 0 && <div className="wr-total" aria-live="polite">
      <div><span>Entry fees</span><span>{formatInr(price.entryFees)}</span></div>
      {price.discount > 0 && <div><span>{price.discountPercent}% off entry fees</span><span>−{formatInr(price.discount)}</span></div>}
      {coupon && price.codeDiscount > 0 && <div><span>Code {coupon.code}</span><span>−{formatInr(price.codeDiscount)}</span></div>}
      {price.bbqPlates > 0 && <div><span>BBQ × {price.bbqPlates}</span><span>{formatInr(price.bbq)}</span></div>}
      <div className="wr-sum"><span>Total</span><span>{formatInr(price.total)}</span></div>
    </div>}

    <div>
      <label className="wr-check"><input type="checkbox" required checked={consent} onChange={event => setConsent(event.target.checked)} /><span>I agree to {TOURNAMENT.venue} and noida.fit using these details and this ID to check eligibility and run the tournament. My partners agreed to me sharing their details{guarded ? ", and I am, or have permission from, the parent or guardian named above" : ""}.<span>See our <a href="/privacy" target="_blank" className="underline">Privacy Policy</a> and <a href="/refund-policy" target="_blank" className="underline">refund policy</a>.</span></span></label>
      {error && <p className="wr-problem" role="alert">{error}</p>}
      <button className="wr-button" disabled={pending}>{pending ? "Saving your registration…" : price && built.length ? price.total === 0 ? "Complete registration" : `Pay ${formatInr(price.total)}` : "Continue to payment"}</button>
    </div>
  </form>;
}
