"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LoaderCircle, Plus, X } from "lucide-react";
import { normalizeIndianMobile } from "@/lib/phone";
import { GSTIN, GST_PERCENT, gstIncluded } from "@/lib/gst";
import { formatInr, parseEventPrice } from "@/lib/pricing";
import type { AppliedCoupon, CouponResult, FriendInput, TicketContact } from "./useEventBooking";
import { teamGrid, type TicketTier } from "@/lib/ticket-tier-labels";

interface Props {
  open: boolean;
  title: string;
  when: string;
  venueName: string;
  priceLabel: string;
  /** What is being bought. Default: "1 ticket". */
  itemLabel?: string;
  eyebrow?: string;
  /** Show the GST included in the total (event tickets). */
  gst?: boolean;
  /** The member's own ticket in paise (priceLabel's amount), for the total with friends. */
  amount?: number;
  /** Friends paid for in this checkout, each at `price` (paise, the ticket type's full price), up to `max`. */
  friends?: { price: number; max: number };
  /** "online": pay on PayU now. "whatsapp": the spot is confirmed now, and the payment link is sent on WhatsApp. */
  mode: "online" | "whatsapp";
  /** The mobile number the member last gave; the summary starts with it filled in. */
  savedPhone?: string;
  /** The account's name, to fill in the name for a spot booked to pay on WhatsApp. */
  savedName?: string;
  /** The signed-in account the spot is booked on. */
  accountEmail?: string;
  pending: boolean;
  error: string | null;
  /** The ticket's price before a discount, shown struck through once a code is applied. */
  fullPriceLabel?: string;
  /** Discount codes, when this checkout takes them. */
  coupons?: { applied: AppliedCoupon | null; apply: (code: string) => Promise<CouponResult>; remove: () => void };
  /** The ticket types to pick from, when the event sells several. */
  /** `picked`: chosen by the member (or a "Join Team" button), not just the first type by default. */
  tiers?: { list: TicketTier[]; selected?: string; picked?: boolean; choose: (id: string) => void };
  /** `coupon`: a code typed and applied by the Pay tap itself. */
  /** `friends`: the friends to pay for with this ticket. */
  onConfirm: (contact: TicketContact, coupon?: AppliedCoupon, friends?: FriendInput[]) => void;
  onClose: () => void;
}

const invalidClass = " border-rose-400! hover:border-rose-300! focus:border-rose-300! focus-visible:outline-rose-300!";
const inputClass = "mt-1.5 min-h-11 w-full rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5 text-[15px] text-white transition-colors hover:border-border-strong focus:border-velocity focus:outline-none";

/**
 * The summary a member confirms before a paid ticket. Online, the ticket is confirmed once PayU confirms the
 * payment. While online payment is off, the spot is confirmed at once and the payment link goes to WhatsApp.
 */
interface FriendRow extends FriendInput { key: number; error?: string }

/** A friend row whose problem is the name (otherwise it's the number). */
const nameBad = (row: FriendRow): boolean => Boolean(row.error) && row.name.trim().length < 2;

/** Checks the friends typed: a name and a 10-digit number each, every number different and not the member's own. Blank rows are dropped. */
function checkFriends(rows: FriendRow[], ownPhone: string): { rows: FriendRow[]; ok: boolean } {
  const seen = new Set<string>();
  const own = normalizeIndianMobile(ownPhone);
  let ok = true;
  const checked = rows.filter(row => row.name.trim() || row.phone.trim()).map(row => {
    const phone = normalizeIndianMobile(row.phone);
    const error = row.name.trim().length < 2 ? "Enter your friend’s name"
      : !phone ? "Enter their 10-digit Indian mobile number"
      : seen.has(phone) || phone === own ? "Each friend needs their own mobile number"
      : undefined;
    if (phone) seen.add(phone);
    if (error) ok = false;
    return { ...row, error };
  });
  return { rows: checked, ok };
}

export function TicketCheckout({ open, title, when, venueName, priceLabel, itemLabel = "1 ticket", eyebrow = "Your ticket", gst = false, amount, friends, mode, savedPhone, savedName, accountEmail, pending, error, fullPriceLabel, coupons, tiers, onConfirm, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const nameId = useId();
  const phoneId = useId();
  const [name, setName] = useState(savedName ?? "");
  const [phone, setPhone] = useState(savedPhone ?? "");
  // Details that arrive after mount (the member has just joined on the details step) fill in empty fields.
  const [prefilled, setPrefilled] = useState({ savedPhone, savedName });
  if (prefilled.savedPhone !== savedPhone || prefilled.savedName !== savedName) {
    setPrefilled({ savedPhone, savedName });
    if (savedPhone && !phone) setPhone(savedPhone);
    if (savedName && !name) setName(savedName);
  }
  const [friendRows, setFriendRows] = useState<FriendRow[]>([]);
  const nextFriendKey = useRef(0);
  const friendCount = friends ? friendRows.length : 0;
  const total = amount === undefined ? undefined : amount + friendCount * (friends?.price ?? 0);
  // A code that takes the whole price off (and no friends to pay for): nothing to pay, the ticket is booked.
  const free = total === 0;
  const payLabel = total === undefined ? priceLabel : free ? "Free" : formatInr(total);
  const tax = gst && total ? gstIncluded(total) : null;
  function addFriend(): void {
    if (!friends || friendRows.length >= friends.max) return;
    nextFriendKey.current += 1;
    setFriendRows(rows => [...rows, { key: nextFriendKey.current, name: "", phone: "" }]);
  }
  function editFriend(key: number, change: Partial<FriendInput>): void {
    setFriendRows(rows => rows.map(row => row.key === key ? { ...row, ...change, error: undefined } : row));
    setProblem(null);
  }
  const [nameError, setNameError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const couponId = useId();
  const [couponCode, setCouponCode] = useState("");
  const [couponError, setCouponError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const applied = coupons?.applied ?? null;
  // A discount code is optional: the field stays behind a link until someone has one.
  const [showCoupon, setShowCoupon] = useState(false);

  // Team tickets ("Team Doom · Premium") are asked as two questions: which side, then which pass.
  const grid = tiers ? teamGrid(tiers.list) : null;
  const side = grid && tiers?.picked ? grid.sideOf(tiers.selected) : undefined;
  const pass = (grid && grid.passOf(tiers?.selected)) ?? grid?.passes[0];
  const [sideError, setSideError] = useState(false);
  function chooseTier(id?: string) {
    if (!id || !tiers) return;
    tiers.choose(id); setCouponCode(""); setCouponError(null); setSideError(false); setProblem(null);
  }

  async function applyCoupon(): Promise<void> {
    if (!coupons || applying) return;
    const code = couponCode.trim();
    if (!code) { setShowCoupon(false); setCouponError(null); return; }
    setApplying(true);
    setCouponError((await coupons.apply(code)).error);
    setApplying(false);
  }
  const whatsapp = mode === "whatsapp";

  // Pay tapped with something missing: the first problem is scrolled to, focused and nudged, and named by the button.
  const formRef = useRef<HTMLFormElement>(null);
  const [problem, setProblem] = useState<{ message: string; at: number } | null>(null);
  const attempts = useRef(0);
  function stop(message: string): void { attempts.current += 1; setProblem({ message, at: attempts.current }); }
  useEffect(() => {
    if (!problem) return;
    const target = formRef.current?.querySelector<HTMLElement>("[data-invalid='true'], [aria-invalid='true']");
    if (!target) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
    const focusable = target.matches("input, button, select, textarea") ? target : target.querySelector<HTMLElement>("input, button");
    focusable?.focus({ preventScroll: true });
    target.classList.remove("field-nudge");
    void target.offsetWidth;
    target.classList.add("field-nudge");
  }, [problem]);
  // An error from the server (payment couldn't start, seat gone) sits below the fields: bring it into view.
  const serverErrorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) serverErrorRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [error]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
    };
  }, [open]);

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (applying) return;
    setProblem(null);
    if (grid && !side) { setSideError(true); stop("Pick a side to continue"); return; }
    const nameMissing = whatsapp && name.trim().length < 2;
    const phoneInvalid = !normalizeIndianMobile(phone);
    setNameError(nameMissing ? "Enter your name" : null);
    setPhoneError(phoneInvalid ? `Enter a 10-digit Indian ${whatsapp ? "WhatsApp" : "mobile"} number` : null);
    if (nameMissing) { stop("Enter your name to continue"); return; }
    if (phoneInvalid) { stop(`Enter your ${whatsapp ? "WhatsApp" : "mobile"} number to continue`); return; }
    let bringing: FriendInput[] = [];
    if (friends && friendRows.length) {
      const checked = checkFriends(friendRows, phone);
      setFriendRows(checked.rows);
      if (!checked.ok) {
        const bad = checked.rows.findIndex(row => row.error);
        stop(`Friend ${bad + 1}: ${checked.rows[bad]?.error ?? "fill in their details"}`);
        return;
      }
      bringing = checked.rows.map(row => ({ name: row.name.trim(), phone: row.phone.trim() }));
    }
    // A code typed but not applied is applied now, so nobody pays full price by missing the Apply button.
    const typed = couponCode.trim();
    if (coupons && !applied && typed) {
      setApplying(true);
      const result = await coupons.apply(typed);
      setApplying(false);
      if (result.error) { setCouponError(`${result.error}. Clear the code to pay without it.`); setShowCoupon(true); stop("That discount code didn’t work"); return; }
      onConfirm({ name: name.trim(), phone }, result.coupon, bringing);
      return;
    }
    onConfirm({ name: name.trim(), phone }, undefined, bringing);
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className="filter-dialog" onCancel={onClose} onClose={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <form ref={formRef} className="filter-dialog-panel" onSubmit={event => void submit(event)} noValidate>
        <div className="mx-auto mt-3 h-1 w-9 rounded-full bg-border-strong sm:hidden" aria-hidden="true" />
        <header className="flex items-center justify-between gap-4 border-b border-border-subtle p-4 sm:p-6">
          <div className="min-w-0"><p className="eyebrow">{eyebrow}</p><h2 id={titleId} className="mt-1 text-xl font-bold">{title}</h2></div>
          <button type="button" aria-label="Close" onClick={onClose} className="motion-press flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border-subtle text-text-secondary"><X className="h-5 w-5" aria-hidden="true" /></button>
        </header>
        <div className="space-y-4 overflow-y-auto p-4 sm:p-6">
          <p className="text-sm text-text-secondary">{when} · {venueName}</p>
          {tiers && grid && <>
            <fieldset>
              <legend className="text-sm font-semibold text-white">Pick your side</legend>
              <div className={`mt-1.5 grid grid-cols-2 gap-2 rounded-xl ${sideError ? "ring-2 ring-rose-400/70 ring-offset-2 ring-offset-surface" : ""}`} role="radiogroup" aria-label="Pick your side" data-invalid={sideError ? "true" : undefined}>
                {grid.sides.map(name => <button key={name} type="button" role="radio" aria-checked={side === name} data-side={name.toLowerCase()} disabled={pending} onClick={() => chooseTier(grid.find(name, pass ?? grid.passes[0])?.id)} className={`team-choice motion-press min-h-16 rounded-xl border-2 px-3 text-base font-black uppercase italic tracking-tight transition-colors ${side === name ? "border-velocity bg-velocity/15 text-white" : "border-border-strong text-text-secondary hover:text-white"}`}>Team {name}</button>)}
              </div>
              {sideError && <p role="alert" className="mt-2 text-sm text-red-300">Pick a side to continue.</p>}
            </fieldset>
            <fieldset>
              <legend className="text-sm font-semibold text-white">Pass</legend>
              <div className="mt-1.5 grid gap-2">
                {grid.passes.map(name => { const tier = grid.find(side ?? grid.sides[0], name)!; const selected = pass === name; return <label key={name} className={`flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-3 ${selected ? "border-velocity bg-velocity/10" : "border-border-strong"}`}>
                  <span className="flex min-w-0 items-start gap-3">
                    <input type="radio" name={`${titleId}-pass`} checked={selected} onChange={() => chooseTier(grid.find(side ?? grid.sides[0], name)?.id)} disabled={pending} className="mt-1 size-4 shrink-0 accent-velocity" />
                    <span className="min-w-0"><span className="block text-sm font-semibold text-white">{name}</span>{tier.description && <span className="mt-0.5 block text-xs text-text-secondary">{tier.description.replace(/^Fight for [^:]+:\s*(.)/i, (_, first: string) => first.toUpperCase())}</span>}</span>
                  </span>
                  <span className="shrink-0 font-mono text-sm font-bold text-white">{formatInr(tier.price * 100)}</span>
                </label>; })}
              </div>
            </fieldset>
          </>}
          {tiers && !grid && <fieldset>
            <legend className="text-sm font-semibold text-white">Ticket</legend>
            <div className="mt-1.5 grid gap-2">
              {tiers.list.map(tier => <label key={tier.id} className={`flex cursor-pointer items-start justify-between gap-3 rounded-lg border p-3 ${tiers.selected === tier.id ? "border-velocity bg-velocity/10" : "border-border-strong"}`}>
                <span className="flex min-w-0 items-start gap-3">
                  <input type="radio" name={`${titleId}-tier`} checked={tiers.selected === tier.id} onChange={() => { tiers.choose(tier.id); setCouponCode(""); setCouponError(null); }} disabled={pending} className="mt-1 size-4 shrink-0 accent-velocity" />
                  <span className="min-w-0"><span className="block text-sm font-semibold text-white">{tier.name}</span>{tier.description && <span className="mt-0.5 block text-xs text-text-secondary">{tier.description}</span>}</span>
                </span>
                <span className="shrink-0 font-mono text-sm font-bold text-white">{formatInr(tier.price * 100)}</span>
              </label>)}
            </div>
          </fieldset>}
          <dl className="rounded-lg border border-border-subtle bg-surface-elevated">
            {applied && fullPriceLabel ? <>
              <div className="flex items-center justify-between gap-3 px-4 pt-3"><dt className="text-sm text-text-secondary">{itemLabel}</dt><dd className="font-mono text-sm text-text-secondary line-through">{fullPriceLabel}</dd></div>
              <div className="flex items-center justify-between gap-3 px-4 pt-1"><dt className="text-sm text-velocity">{applied.code} · {applied.label}</dt><dd className="font-mono text-sm text-velocity">−{formatInr(Math.max(0, (parseEventPrice(fullPriceLabel).amount || 0) - applied.amount))}</dd></div>
              <div className={`flex items-center justify-between gap-3 px-4 pt-2 ${friendCount ? "" : "pb-3"}`}><dt className="text-sm font-semibold text-white">{friendCount ? "Your ticket" : "You pay"}</dt><dd className={`font-mono font-bold text-white ${friendCount ? "text-sm" : "text-lg"}`}>{priceLabel}</dd></div>
            </> : <div className={`flex items-center justify-between gap-3 px-4 ${friendCount ? "pt-3" : "py-3"}`}><dt className="text-sm text-text-secondary">{friendCount ? "Your ticket" : itemLabel}</dt><dd className={`font-mono font-bold text-white ${friendCount ? "text-sm" : "text-lg"}`}>{priceLabel}</dd></div>}
            {friends && friendCount > 0 && <>
              <div className="flex items-center justify-between gap-3 px-4 pt-1"><dt className="text-sm text-text-secondary">{friendCount} {friendCount === 1 ? "friend" : "friends"} × {formatInr(friends.price)}</dt><dd className="font-mono text-sm text-white">{formatInr(friendCount * friends.price)}</dd></div>
              <div className="mt-2 flex items-center justify-between gap-3 border-t border-border-subtle px-4 py-3"><dt className="text-sm font-semibold text-white">Total</dt><dd className="font-mono text-lg font-bold text-white">{payLabel}</dd></div>
            </>}
          </dl>
          {tax && <p className="-mt-2 text-xs leading-relaxed text-text-secondary">Includes {GST_PERCENT}% GST: {formatInr(tax.net)} + {formatInr(tax.gst)}<br />GSTIN {GSTIN}</p>}
          {coupons && (applied
            ? <p className="flex items-center justify-between gap-3 text-sm text-text-secondary"><span className="font-semibold text-white">{applied.code}</span><button type="button" onClick={() => { coupons.remove(); setCouponCode(""); setCouponError(null); setShowCoupon(false); }} className="min-h-11 px-2 text-sm font-semibold text-text-secondary underline hover:text-white">Remove</button></p>
            : !showCoupon ? <button type="button" onClick={() => setShowCoupon(true)} className="min-h-11 self-start text-sm font-semibold text-text-secondary underline underline-offset-2 hover:text-white">Have a discount code?</button>
            : <div>
              <label htmlFor={couponId} className="text-sm font-semibold text-white">Discount code <span className="font-normal text-text-secondary">(optional)</span></label>
              <div className="mt-1.5 flex gap-2">
                <input id={couponId} type="text" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={20} value={couponCode} onChange={event => { setCouponCode(event.target.value.toUpperCase()); setCouponError(null); }} onKeyDown={event => { if (event.key === "Enter" && couponCode.trim()) { event.preventDefault(); void applyCoupon(); } }} autoFocus placeholder="CODE" aria-invalid={Boolean(couponError)} aria-describedby={couponError ? `${couponId}-error` : undefined} className={`${inputClass.replace("mt-1.5 ", "")} font-mono uppercase`} />
                <button type="button" onClick={() => void applyCoupon()} disabled={applying || pending} className="button-secondary shrink-0">{applying ? <LoaderCircle className="h-4 w-4 animate-spin" aria-label="Checking" /> : "Apply"}</button>
              </div>
              {couponError && <p id={`${couponId}-error`} role="alert" className="mt-1.5 text-xs text-rose-200">{couponError}</p>}
            </div>)}
          {whatsapp && accountEmail && <p className="break-words text-xs text-text-secondary">Booking on your account <span className="font-semibold text-white">{accountEmail}</span></p>}
          {whatsapp && <div>
            <label htmlFor={nameId} className="text-sm font-semibold text-white">Your name</label>
            <input id={nameId} type="text" autoComplete="name" required maxLength={60} value={name} onChange={event => { setName(event.target.value); setNameError(null); setProblem(null); }} placeholder="Full name" aria-invalid={Boolean(nameError)} aria-describedby={nameError ? `${nameId}-error` : undefined} className={inputClass + (nameError ? invalidClass : "")} />
            {nameError && <p id={`${nameId}-error`} className="mt-1.5 text-xs text-rose-200">{nameError}</p>}
          </div>}
          <div>
            <label htmlFor={phoneId} className="text-sm font-semibold text-white">{whatsapp ? "WhatsApp number" : "Mobile number"}</label>
            <input id={phoneId} type="tel" inputMode="tel" autoComplete="tel" required maxLength={20} value={phone} onChange={event => { setPhone(event.target.value); setPhoneError(null); setProblem(null); }} placeholder="98XXXXXXX" aria-invalid={Boolean(phoneError)} aria-describedby={phoneError ? `${phoneId}-hint` : undefined} className={inputClass + (phoneError ? invalidClass : "")} />
            {phoneError && <p id={`${phoneId}-hint`} className="mt-1.5 text-xs text-rose-200">{phoneError}</p>}
          </div>
          {friends && !whatsapp && <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-white">Bring friends <span className="font-normal text-text-secondary">(optional)</span></legend>
            <p className="text-xs text-text-secondary">{formatInr(friends.price)} each. Every friend gets their own pass with a QR code to share. A discount code covers your ticket only.</p>
            {friendRows.map((row, index) => <div key={row.key} className="rounded-lg border border-border-subtle p-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-text-secondary">Friend {index + 1}</p>
                <button type="button" onClick={() => setFriendRows(rows => rows.filter(item => item.key !== row.key))} disabled={pending} aria-label={`Remove friend ${index + 1}`} className="flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary hover:text-white"><X className="h-4 w-4" aria-hidden="true" /></button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <input type="text" autoComplete="off" maxLength={80} value={row.name} onChange={event => editFriend(row.key, { name: event.target.value })} placeholder="Name" aria-label={`Friend ${index + 1}’s name`} aria-invalid={nameBad(row)} aria-describedby={row.error ? `${titleId}-friend-${row.key}` : undefined} className={inputClass.replace("mt-1.5 ", "") + (nameBad(row) ? invalidClass : "")} />
                <input type="tel" inputMode="tel" autoComplete="off" maxLength={20} value={row.phone} onChange={event => editFriend(row.key, { phone: event.target.value })} placeholder="Mobile number" aria-label={`Friend ${index + 1}’s mobile number`} aria-invalid={Boolean(row.error) && !nameBad(row)} aria-describedby={row.error ? `${titleId}-friend-${row.key}` : undefined} className={inputClass.replace("mt-1.5 ", "") + (row.error && !nameBad(row) ? invalidClass : "")} />
              </div>
              {row.error && <p id={`${titleId}-friend-${row.key}`} className="mt-1.5 text-xs text-rose-200">{row.error}</p>}
            </div>)}
            {friendRows.length < friends.max
              ? <button type="button" onClick={addFriend} disabled={pending} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-velocity hover:text-velocity-glow"><Plus className="h-4 w-4" aria-hidden="true" />Add a friend</button>
              : <p className="text-xs text-text-secondary">You can bring up to {friends.max} friends.</p>}
          </fieldset>}
          <p className="text-xs text-text-secondary">By {whatsapp || free ? "booking" : "paying"}, you agree to the <a href="/terms" target="_blank" className="font-semibold text-velocity underline">Terms</a> and <a href="/refund-policy" target="_blank" className="font-semibold text-velocity underline">Refund Policy</a>.</p>
          {error && <p ref={serverErrorRef} role="alert" className="field-nudge rounded-lg border border-rose-400/60 bg-rose-400/10 p-3 text-sm text-rose-200">{error}</p>}
        </div>
        <div className="filter-dialog-actions flex flex-wrap gap-3 border-t border-border-subtle p-4 sm:p-6">
          {problem && <div key={problem.at} role="alert" className="field-nudge flex w-full items-center gap-2 rounded-lg border border-rose-400/60 bg-rose-400/10 px-3 py-2 text-sm font-medium text-rose-100"><span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-rose-400 text-xs font-black text-slate-950">!</span>{problem.message}</div>}
          <button type="button" onClick={onClose} className="button-secondary">Not now</button>
          <button type="submit" disabled={pending || applying} className="button-primary flex-1">
            {(pending || applying) && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {whatsapp ? "Confirm my spot" : free ? "Get my free ticket" : `Pay ${payLabel}`}
          </button>
        </div>
      </form>
    </dialog>
  );
}
