"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Camera, Check, Plus } from "lucide-react";
import { formatInr } from "@/lib/pricing";
import { ageOn, CATEGORIES, categoryById, discountFor, EARLY_BIRD, entryProblem, leadProblem, leadSoFar, needsGuardian, partnersOf, PER_PERSON_FEE, playerKey, playerSchema, quote, TOURNAMENT, TOURNAMENT_PATH, type Bbq, type Category, type CodeTerms, type EntryFees, type Gender, type Player, type RegistrationEntry, type RegistrationInput } from "@/lib/tournament/winter-rally";
import { openGateway, send } from "./gateway";
import { IdCheck, scanId, type IdReading, type IdScan } from "./IdCheck";

interface PlayerDraft { name: string; phone: string; dob: string; gender: Gender | ""; rating: string; bbq: Bbq | "" }
const blank = (name = ""): PlayerDraft => ({ name, phone: "", dob: "", gender: "", rating: "", bbq: "" });

/** The player as the server takes it, or null while something is missing or invalid. */
function toPlayer(draft: PlayerDraft): Player | null {
  if (!draft.bbq) return null;
  const parsed = playerSchema.safeParse({ ...draft, rating: draft.rating.trim() ? Number(draft.rating) : null });
  return parsed.success ? parsed.data : null;
}
/** What is still missing from a player, in words, or null. */
function missing(draft: PlayerDraft, who: string, gender = true): string | null {
  if (draft.name.trim().length < 2) return `Add ${who} full name`;
  if (draft.phone.replace(/\D/g, "").length < 10) return `Add ${who} 10-digit mobile number`;
  if (!draft.dob) return `Add ${who} date of birth`;
  if (gender && !draft.gender) return `Choose ${who} gender`;
  if (!draft.bbq) return `Choose veg or non-veg BBQ for ${who === "your" ? "yourself" : draft.name.trim()}`;
  return !gender || toPlayer(draft) ? null : `Check ${who} details`;
}

/** Phone photos are often over the upload limit: redraw at a readable size. This also drops the photo's location data. */
async function shrink(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error("This photo can’t be read. Use a JPEG or PNG, or take a new photo."); });
  // Several photos go in one upload: this keeps each well under a megabyte and still sharp enough to read.
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .8));
  if (!blob) throw new Error("This photo can’t be read. Try another one.");
  return blob;
}

/** Take or choose an ID photo. */
function IdPhotoField({ photo, label, onChoose }: { photo: File | undefined | null; label: string; onChoose: (file: File | null) => void }) {
  return <label className="wr-photo" data-done={photo ? "" : undefined}><input type="file" accept="image/*" aria-label={label} onChange={event => onChoose(event.target.files?.[0] ?? null)} />{photo ? <Check size={24} aria-hidden="true" /> : <Camera size={24} aria-hidden="true" />}<span><strong>{photo ? "ID photo added" : label}</strong><small>{photo ? "Tap to change" : "We read the name and date of birth from it"}</small></span></label>;
}

/** A row of big tap targets for one choice. */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T | ""; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return <div className="wr-field" role="radiogroup" aria-label={label}>{label}
    <div className="wr-choice">{options.map(([key, text]) => <label key={key} className="wr-pill"><input type="radio" checked={value === key} onChange={() => onChange(key)} /><span>{text}</span></label>)}</div>
  </div>;
}
const GENDERS = [["male", "Male"], ["female", "Female"], ["other", "Other"]] as const;
const BBQS = [["veg", "Veg"], ["non-veg", "Non-veg"]] as const;

/** Name, number, birth date, gender and BBQ; the DUPR rating only when a rated event needs it. */
/** `own`: the member, whose gender is asked with the events it filters. */
/** `only`: the event is for one gender, so that is the only one offered. */
function PlayerFields({ value, onChange, own = false, rated = false, only }: { value: PlayerDraft; onChange: (value: PlayerDraft) => void; own?: boolean; rated?: boolean; only?: "male" | "female" }) {
  const set = (change: Partial<PlayerDraft>) => onChange({ ...value, ...change });
  return <div className="wr-fields">
    <label className="wr-field">Full name, as on the ID<input required minLength={2} maxLength={60} autoComplete={own ? "name" : "off"} autoCapitalize="words" value={value.name} onChange={event => set({ name: event.target.value })} /></label>
    <label className="wr-field wr-half">Mobile number<input required type="tel" inputMode="tel" minLength={10} maxLength={16} autoComplete={own ? "tel-national" : "off"} value={value.phone} onChange={event => set({ phone: event.target.value })} /></label>
    <label className="wr-field wr-half">Date of birth<input required type="date" min="1920-01-01" max="2026-12-31" value={value.dob} onChange={event => set({ dob: event.target.value })} /></label>
    {!own && <Choice label="Gender" value={value.gender} options={only ? GENDERS.filter(([key]) => key === only) : GENDERS} onChange={gender => set({ gender })} />}
    <Choice label="Unlimited BBQ, included" value={value.bbq} options={BBQS} onChange={bbq => set({ bbq })} />
    {rated && <label className="wr-field">DUPR doubles rating (optional)<input type="number" inputMode="decimal" min={1} max={8} step={.001} value={value.rating} onChange={event => set({ rating: event.target.value })} /><small>Leave empty if there’s none yet. The venue checks it.</small></label>}
  </div>;
}

const DAYS = [{ day: 1, short: "Sat 9 Jan", title: "Open age groups" }, { day: 2, short: "Sun 10 Jan", title: "DUPR-rated" }] as const;
const STEPS = ["You", "Events", "Partners", "Pay"] as const;

/** Only the events that fit, a day at a time. */
function EventPicker({ lead, chosen, onToggle, onGender }: { lead: PlayerDraft; chosen: ReadonlySet<string>; onToggle: (id: string, on: boolean) => void; onGender: (gender: Gender) => void }) {
  const [day, setDay] = useState<1 | 2>(1);
  const [showAll, setShowAll] = useState(false);
  const known = leadSoFar(lead);
  const today = CATEGORIES.filter(category => category.day === day);
  const fits = (category: Category) => !leadProblem(category, known);
  // Only events for the other gender are hidden. The rest show, greyed out with the reason when your age or rating
  // doesn't fit, so every division on the poster is always there to see.
  const otherGender = (category: Category) => Boolean(category.gender && known.gender && category.gender !== known.gender);
  const hidden = today.filter(category => otherGender(category) && !fits(category) && !chosen.has(category.id));
  const shown = showAll ? today : today.filter(category => !hidden.includes(category));
  const groups = [...new Set(shown.map(category => category.group))];
  const who = known.gender === "female" ? "women" : known.gender === "male" ? "men" : known.gender ? "you" : null;
  return <div className="wr-step">
    <Choice label="You’re playing as" value={lead.gender} options={GENDERS} onChange={onGender} />
    {who && <p className="wr-hint">Showing events open to {who}{known.dob ? ` aged ${ageOn(known.dob, TOURNAMENT.days[1])}` : ""}{known.gender === "other" ? ": Mixed Doubles and the Sunday events" : ""}.</p>}
    {!who ? <p className="wr-hint">Choose your gender to see the events you can enter.</p> : <>
    <div className="wr-tabs" role="group" aria-label="Day">{DAYS.map(item => {
      const picked = CATEGORIES.filter(category => category.day === item.day && chosen.has(category.id)).length;
      return <button key={item.day} type="button" aria-pressed={day === item.day} onClick={() => { setDay(item.day); setShowAll(false); }}><strong>{item.short}</strong><span>{picked ? `${item.title} · ${picked} picked` : item.title}</span></button>;
    })}</div>
    <div key={day} className="wr-groups">
      {groups.map(group => {
        const list = shown.filter(category => category.group === group);
        return <div key={group} className="wr-group"><h3>{group}</h3><div className="wr-chips" data-rules={day === 2 || undefined}>{list.map(category => {
          const on = chosen.has(category.id), problem = leadProblem(category, known);
          return <label key={category.id} className="wr-chip" data-off={problem && !on ? "" : undefined}>
            <input type="checkbox" checked={on} disabled={Boolean(problem) && !on} onChange={event => onToggle(category.id, event.target.checked)} />
            <span className="wr-tick" aria-hidden="true">{on && <Check size={16} strokeWidth={3.5} />}</span>
            <span>{category.name}{(day === 2 || problem) && <small>{problem && category.minAge && known.dob && problem.endsWith("or older only") ? `${problem}; you’re ${ageOn(known.dob, TOURNAMENT.days[category.day])}` : problem ?? category.rule}</small>}</span>
          </label>;
        })}</div></div>;
      })}
      {!groups.length && <p>No events on this day fit you.</p>}
    </div>
    {hidden.length > 0 && <p className="wr-hint">{showAll ? "Greyed-out events are for another gender, age or rating." : `${hidden.length} ${who === "women" ? "men’s" : who === "men" ? "women’s" : "single-gender"} ${hidden.length === 1 ? "event is" : "events are"} hidden.`} <button type="button" className="wr-link wr-inline" onClick={() => setShowAll(!showAll)}>{showAll ? "Hide them" : "Show them"}</button></p>}
    </>}
  </div>;
}

export function RegistrationForm({ name, fees, codes, earlyBird = false }: { name: string; fees: EntryFees; /** The event takes discount codes. */ codes: boolean; /** Early-bird places are left: the server checks again at payment. */ earlyBird?: boolean }) {
  const router = useRouter();
  const top = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [lead, setLead] = useState(() => blank(name));
  const [chosenIds, setChosenIds] = useState<string[]>([]);
  /** Each partner once; doubles events point at one by index. */
  const [partners, setPartners] = useState<PlayerDraft[]>([]);
  const [pick, setPick] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<number | null>(null);
  const [guardian, setGuardian] = useState({ name: "", phone: "" });
  const [photo, setPhoto] = useState<File | null>(null);
  const [scan, setScan] = useState<IdScan | null>(null);
  const scanning = useRef<File | null>(null);
  /** Each partner's ID photo and what was read off it, by their place in `partners`. */
  const [partnerPhotos, setPartnerPhotos] = useState<Record<number, File>>({});
  const [partnerScans, setPartnerScans] = useState<Record<number, IdScan>>({});
  const partnerScanning = useRef<Record<number, File | null>>({});
  const [codeOpen, setCodeOpen] = useState(false);
  const [code, setCode] = useState("");
  const [coupon, setCoupon] = useState<(CodeTerms & { code: string; label: string }) | null>(null);
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const idRead = scan?.state === "done" ? scan.birth : null;
  /** The name on the ID goes straight into the name field; its date of birth fills an empty one (a typed date that differs is offered the ID's). */
  const fillFrom = (draft: PlayerDraft, { birth, name }: IdReading): PlayerDraft => ({ ...draft, ...(birth?.dob && !draft.dob ? { dob: birth.dob } : {}), ...(name ? { name } : {}) });
  /** The ID is read on the phone; its date of birth fills the form if none is typed yet. */
  function choosePhoto(file: File | null) {
    setPhoto(file); scanning.current = file;
    if (!file) return setScan(null);
    setScan({ state: "reading" });
    scanId(file).then(reading => {
      if (scanning.current !== file) return;
      setScan({ state: "done", ...reading });
      setLead(current => fillFrom(current, reading));
    }, () => { if (scanning.current === file) setScan({ state: "failed" }); });
  }

  function choosePartnerPhoto(index: number, file: File | null) {
    partnerScanning.current[index] = file;
    setPartnerPhotos(current => { const next = { ...current }; if (file) next[index] = file; else delete next[index]; return next; });
    if (!file) return setPartnerScans(current => { const next = { ...current }; delete next[index]; return next; });
    setPartnerScans(current => ({ ...current, [index]: { state: "reading" } }));
    scanId(file).then(reading => {
      if (partnerScanning.current[index] !== file) return;
      setPartnerScans(current => ({ ...current, [index]: { state: "done", ...reading } }));
      setPartners(list => list.map((person, at) => at === index ? fillFrom(person, reading) : person));
    }, () => { if (partnerScanning.current[index] === file) setPartnerScans(current => ({ ...current, [index]: { state: "failed" } })); });
  }

  const chosen = CATEGORIES.filter(category => chosenIds.includes(category.id));
  const doubles = chosen.filter(category => category.format === "doubles");
  const partnerOf = (category: Category) => pick[category.id] === undefined ? undefined : partners[pick[category.id]];
  const leadPlayer = toPlayer(lead);
  const built: RegistrationEntry[] = chosen.map(category => {
    const draft = partnerOf(category), partner = draft && toPlayer(draft);
    return { category: category.id, ...(partner ? { partner } : {}) };
  });
  const price = quote(built, fees, coupon, earlyBird);
  const guarded = leadPlayer ? needsGuardian(leadPlayer, built) : false;
  const rated = chosen.some(category => category.rating);
  const steps = STEPS.filter(item => item !== "Partners" || doubles.length > 0);
  const current = steps[Math.min(step, steps.length - 1)];

  function toggle(id: string, on: boolean) {
    setChosenIds(list => on ? [...list, id] : list.filter(item => item !== id));
    if (on && categoryById(id)?.format === "doubles" && pick[id] === undefined && partners.length === 0) {
      setPartners([{ ...blank(), gender: categoryById(id)?.gender ?? "" }]); setPick(map => ({ ...map, [id]: 0 })); setEditing(0);
    }
  }
  /** Swaps this event's one partner for a new, empty one; an empty form no event uses is reused, not stacked. */
  function newPartner(categoryId: string) {
    const used = new Set(Object.entries(pick).filter(([id]) => id !== categoryId).map(([, at]) => at));
    const spare = partners.findIndex((person, at) => !used.has(at) && !person.name.trim() && !person.phone.trim() && !person.dob && !partnerPhotos[at]);
    const gender = categoryById(categoryId)?.gender ?? "";
    const at = spare >= 0 ? spare : partners.length;
    setPartners(list => spare >= 0 ? list.map((person, i) => i === spare ? { ...person, gender } : person) : [...list, { ...blank(), gender }]);
    setPick(map => ({ ...map, [categoryId]: at }));
    setEditing(at);
  }

  /** Why this step can't move on yet, or null. */
  function stepProblem(name: (typeof STEPS)[number]): string | null {
    if (name === "You") {
      if (!photo) return "Add a photo of your ID";
      return missing(lead, "your", false);
    }
    if (name === "Events") {
      if (!lead.gender) return "Choose your gender";
      if (!toPlayer(lead)) return "Check your details";
      if (!chosen.length) return "Pick at least one event";
      const own = chosen.find(category => leadProblem(category, leadSoFar(lead)));
      if (own) return `${own.group} ${own.name}: ${leadProblem(own, leadSoFar(lead))}`;
      return null;
    }
    if (name === "Partners") {
      for (const category of doubles) {
        const draft = partnerOf(category);
        if (!draft) return `Choose your partner for ${category.group} ${category.name}`;
        if (!partnerPhotos[pick[category.id]]) return `Add a photo of ${draft.name.trim().length >= 2 ? `${draft.name.trim()}’s` : "your partner’s"} ID (${category.group} ${category.name})`;
        const gap = missing(draft, "your partner’s");
        if (gap) return `${category.group} ${category.name}: ${gap}`;
        const pair = leadPlayer && entryProblem(category, leadPlayer, toPlayer(draft)!);
        if (pair) return `${category.group} ${category.name}: ${pair}`;
      }
      return null;
    }
    if (guarded && (guardian.name.trim().length < 2 || guardian.phone.replace(/\D/g, "").length < 10)) return "Add a parent or guardian’s name and mobile number";
    if (!consent) return "Tick the box to agree";
    if (!price) return "Prices aren’t available yet";
    return null;
  }
  function go(to: number) {
    setError(null); setStep(to);
    requestAnimationFrame(() => top.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }
  function next() {
    const problem = stepProblem(current);
    if (problem) return setError(problem);
    go(step + 1);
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
    if (current !== "Pay") return next();
    for (const [index, name] of steps.entries()) {
      const problem = stepProblem(name);
      if (problem) { if (index !== step) go(index); return setError(problem); }
    }
    if (!leadPlayer || !price || !photo) return;
    setPending(true); setError(null);
    try {
      const body = new FormData();
      const data: RegistrationInput = { lead: leadPlayer, entries: built, ...(guarded ? { guardian } : {}), ...(coupon ? { coupon: coupon.code } : {}), ...(idRead ? { idRead } : {}), partnerIdReads: partnersOf(built).map(partner => { const at = partners.findIndex(draft => playerKey(draft) === playerKey(partner)); const read = partnerScans[at]; return read?.state === "done" && read.birth ? read.birth : null; }), amount: price.total, consent: true };
      body.set("data", JSON.stringify(data));
      body.set("id", await shrink(photo), "id.jpg");
      // One photo a partner, in the order the server lists them: the first time each appears.
      for (const [index, partner] of partnersOf(built).entries()) {
        const at = partners.findIndex((draft, place) => partnerPhotos[place] && playerKey(draft) === playerKey(partner));
        if (at < 0) throw new Error(`Add a photo of ${partner.name}’s ID`);
        body.set(`partner-id-${index}`, await shrink(partnerPhotos[at]), `partner-${index}.jpg`);
      }
      if ([...body.values()].reduce((sum, value) => sum + (typeof value === "string" ? value.length : value.size), 0) > 5 * 1024 * 1024) throw new Error("The ID photos are too large together. Take them again, a little further away.");
      const result = await send("/api/tournament/register", { body });
      if ((result as { free?: boolean } | null)?.free) { router.push(`${TOURNAMENT_PATH}?payment=registered`); router.refresh(); window.scrollTo({ top: 0 }); return; }
      openGateway(result);
    } catch (failure) { setError((failure as Error).message); setPending(false); }
  }

  const nudge = chosen.length ? discountFor(chosen.length + 1) > discountFor(chosen.length) ? `Add one more event for ${discountFor(chosen.length + 1)}% off` : null : null;

  return <form className="wr-form wr-wizard" onSubmit={submit} noValidate>
    <div ref={top} className="wr-steps" aria-label={`Step ${step + 1} of ${steps.length}: ${current}`}>{steps.map((item, index) => <span key={item} data-state={index < step ? "done" : index === step ? "now" : undefined}><b>{index < step ? <Check size={14} strokeWidth={3.5} aria-hidden="true" /> : index + 1}</b>{item}</span>)}</div>

    {current === "You" && <div className="wr-step">
      <header className="wr-step-head"><h3 className="wr-step-title">Your details</h3><p>Add a photo ID; we fill in the rest.</p></header>
      <IdPhotoField photo={photo} label="Photo of your ID" onChoose={choosePhoto} />
      <IdCheck scan={scan} typedDob={lead.dob} known={leadSoFar(lead)} chosen={[]} onUseDob={dob => setLead(value => ({ ...value, dob }))} />
      <p className="wr-hint">On Aadhaar, cover the first 8 digits. Only admins see it; deleted after 17 Jan.</p>
      <PlayerFields own value={lead} onChange={setLead} />
    </div>}

    {current === "Events" && <div className="wr-step">
      <header className="wr-step-head"><h3 className="wr-step-title">Pick events</h3><p>{formatInr(PER_PERSON_FEE)} each, BBQ included. Up to 25% off{earlyBird ? `, plus ${EARLY_BIRD.percent}% early bird` : ""}.</p></header>
      <EventPicker lead={lead} chosen={new Set(chosenIds)} onToggle={toggle} onGender={gender => {
        setLead(value => ({ ...value, gender })); setError(null);
        // Events for the other gender come off; the list below now hides them.
        setChosenIds(list => list.filter(id => { const category = categoryById(id); return !category?.gender || category.gender === gender; }));
      }} />
      {rated && <div className="wr-step-extra"><label className="wr-field">Your DUPR doubles rating (optional)<input type="number" inputMode="decimal" min={1} max={8} step={.001} value={lead.rating} onChange={event => setLead({ ...lead, rating: event.target.value })} /><small>For the DUPR-rated events. Leave empty if there’s none; the venue checks it.</small></label></div>}
    </div>}

    {current === "Partners" && <div className="wr-step">
      <header className="wr-step-head"><h3 className="wr-step-title">Partners</h3><p>One per event, with their ID. {formatInr(PER_PERSON_FEE)} each.</p></header>
      {doubles.map(category => {
        const index = pick[category.id], draft = partnerOf(category);
        const ready = draft && toPlayer(draft);
        const pair = ready && leadPlayer ? entryProblem(category, leadPlayer, ready) : null;
        const open = draft && (editing === index || !ready || !partnerPhotos[index]);
        return <div key={category.id} className="wr-entry">
          <h4>{category.group} {category.name}</h4>
          <p className="wr-hint">{category.rule}</p>
          {(() => {
            // One partner per event. The chips switch between people already entered; "Someone else" starts a new one,
            // and is hidden while this event's partner is a new form still being filled in.
            const fits = (person: PlayerDraft) => !category.gender || !person.gender || person.gender === category.gender;
            const choices = partners.map((person, at) => ({ person, at })).filter(({ person, at }) => at !== index && person.name.trim().length >= 2 && toPlayer(person) && partnerPhotos[at] && fits(person));
            const filling = Boolean(draft && (!ready || !partnerPhotos[index]) && editing === index);
            if (!choices.length && filling) return null;
            return <div className="wr-reuse" role="radiogroup" aria-label={`Partner for ${category.group} ${category.name}`}>
              <span className="wr-reuse-label">{filling ? "Adding someone new below. Or play with:" : draft ? "Partner (one per event)" : choices.length ? "Pick your partner, or add someone" : "Who are you playing with?"}</span>
              {draft && draft.name.trim().length >= 2 && <button type="button" role="radio" aria-checked="true" data-on><Check size={16} strokeWidth={3} aria-hidden="true" />{draft.name.trim()}</button>}
              {choices.map(({ person, at }) => <button key={at} type="button" role="radio" aria-checked="false" onClick={() => { setPick(map => ({ ...map, [category.id]: at })); setEditing(null); }}>{person.name.trim()}</button>)}
              {!filling && <button type="button" className="wr-new" onClick={() => newPartner(category.id)}><Plus size={16} aria-hidden="true" /> {draft ? "Someone else" : "Add a partner"}</button>}
            </div>;
          })()}
          {open ? <div className="wr-step">
            <IdPhotoField photo={partnerPhotos[index]} label={draft.name.trim().length >= 2 ? `Photo of ${draft.name.trim()}’s ID` : "Photo of your partner’s ID"} onChoose={file => choosePartnerPhoto(index, file)} />
            <IdCheck scan={partnerScans[index] ?? null} whose={draft.name.trim().length >= 2 ? `${draft.name.trim().split(/\s+/)[0]}’s` : "Your partner’s"} typedDob={draft.dob} known={leadSoFar(draft)} chosen={[]} onUseDob={dob => setPartners(list => list.map((person, at) => at === index ? { ...person, dob } : person))} />
            <PlayerFields value={draft} rated={Boolean(category.rating)} only={category.gender} onChange={value => setPartners(list => list.map((person, at) => at === index ? value : person))} />
          </div>
            : ready && <p className="wr-picked">{ready.name}, {ready.bbq === "veg" ? "veg" : "non-veg"} BBQ, ID added · <button type="button" className="wr-link wr-inline" onClick={() => setEditing(index)}>Edit</button></p>}
          {pair && <p className="wr-problem" role="alert">Not eligible together: {pair}</p>}
        </div>;
      })}
    </div>}

    {current === "Pay" && <div className="wr-step">
      <header className="wr-step-head"><h3 className="wr-step-title">Review &amp; pay</h3><p>Check everything, then pay.</p></header>
      <ul className="wr-summary">{chosen.map(category => <li key={category.id}><strong>{category.group} {category.name}</strong><span>{category.day === 1 ? "Sat 9 Jan" : "Sun 10 Jan"}{category.format === "doubles" && partnerOf(category) ? ` · with ${partnerOf(category)!.name.trim()}` : ""}</span></li>)}</ul>
      {guarded && <div><p className="wr-field">Parent or guardian <small>A player is under 18.</small></p><div className="wr-fields">
        <label className="wr-field wr-half">Full name<input minLength={2} maxLength={60} value={guardian.name} onChange={event => setGuardian({ ...guardian, name: event.target.value })} /></label>
        <label className="wr-field wr-half">Mobile number<input type="tel" inputMode="tel" minLength={10} maxLength={16} value={guardian.phone} onChange={event => setGuardian({ ...guardian, phone: event.target.value })} /></label>
      </div></div>}
      {codes && (coupon ? <p className="wr-actions"><strong>{coupon.code}: {coupon.label}</strong><button type="button" className="wr-link wr-inline" onClick={() => { setCoupon(null); setCode(""); }}>Remove</button></p>
        : !codeOpen ? <button type="button" className="wr-link wr-inline" onClick={() => setCodeOpen(true)}>Have a discount code?</button>
          : <div className="wr-code"><label className="wr-field">Discount code<input autoFocus value={code} maxLength={40} autoCapitalize="characters" autoComplete="off" onChange={event => setCode(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void applyCode(); } }} /></label><button type="button" disabled={checking} onClick={applyCode}>{checking ? "Checking…" : "Apply"}</button></div>)}
      {codeError && <p className="wr-problem" role="alert">{codeError}</p>}
      {price && <div className="wr-total" aria-live="polite">
        <div><span>{price.people} × {formatInr(PER_PERSON_FEE)}, BBQ included</span><span>{formatInr(price.entryFees)}</span></div>
        {price.discount > 0 && <div><span>{price.discountPercent}% off for {built.length} events</span><span>−{formatInr(price.discount)}</span></div>}
        {price.earlyBird > 0 && <div><span>Early bird, extra {EARLY_BIRD.percent}% off</span><span>−{formatInr(price.earlyBird)}</span></div>}
        {coupon && price.codeDiscount > 0 && <div><span>Code {coupon.code}</span><span>−{formatInr(price.codeDiscount)}</span></div>}
        <div className="wr-sum"><span>Total</span><span>{formatInr(price.total)}</span></div>
      </div>}
      <p className="wr-hint"><strong>No refund</strong> if you or a partner back out on the day of the tournament.</p>
      <label className="wr-check"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} /><span>I agree to {TOURNAMENT.venue} and noida.fit using these details and my ID to check eligibility and run the tournament, and my partners agreed. I understand there’s no refund for backing out on the day{guarded ? "; I am, or have permission from, the guardian above" : ""}. <a href="/privacy" target="_blank" className="underline">Privacy</a> · <a href="/refund-policy" target="_blank" className="underline">Refunds</a></span></label>
    </div>}

    <div className="wr-bar">
      {error && <p className="wr-problem" role="alert">{error}</p>}
      {nudge && current === "Events" && !error && <p className="wr-nudge">{nudge}</p>}
      <div className="wr-bar-row">
        {step > 0 ? <button type="button" className="wr-back" onClick={() => go(step - 1)} aria-label="Back"><ArrowLeft size={20} aria-hidden="true" /></button> : null}
        <p className="wr-bar-total">{price && chosen.length ? <><strong>{formatInr(price.total)}</strong><span>{chosen.length} {chosen.length === 1 ? "event" : "events"}{price.discountPercent ? `, ${price.discountPercent}% off` : ""}{price.earlyBird ? ", early bird" : ""}</span></> : <span>Step {step + 1} of {steps.length}</span>}</p>
        <button className="wr-button" disabled={pending}>{pending ? "Saving…" : current === "Pay" ? price?.total === 0 ? "Register" : `Pay ${price ? formatInr(price.total) : ""}` : "Next"}</button>
      </div>
    </div>
  </form>;
}
