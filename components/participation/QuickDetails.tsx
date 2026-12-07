"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, X } from "lucide-react";
import { emailLookupSchema } from "@/components/auth/validation";
import { normalizeIndianMobile } from "@/lib/phone";
import { bookingReturnPath, loginUrl } from "./useParticipation";
import type { QuickDetailsError } from "./useEventBooking";

/** What the details step sends to make the instant account (the consents are ticked to get this far). */
export interface QuickDetailsInput {
  name: string;
  email: string;
  phone: string;
}

interface Props {
  open: boolean;
  /** A paid session goes on to the ticket step; a free one is RSVPed at once. */
  paid: boolean;
  title: string;
  when: string;
  venueName: string;
  pending: boolean;
  error: QuickDetailsError | null;
  onSubmit: (details: QuickDetailsInput) => void;
  onClose: () => void;
}

const inputClass = "mt-1.5 min-h-11 w-full rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5 text-[15px] text-white transition-colors hover:border-border-strong focus:border-velocity focus:outline-none";

/**
 * The booking sheet's first step for someone signed out: name, email and mobile number make a .fit ID on the
 * spot (no password), and the booking carries straight on. Signing in, or Google, come back to book (`book=1`).
 */
export function QuickDetails({ open, paid, title, when, venueName, pending, error, onSubmit, onClose }: Props) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const nameId = useId();
  const emailId = useId();
  const phoneId = useId();
  const errorId = useId();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState({ terms: false, privacy: false });
  const [problems, setProblems] = useState<{ name?: string; email?: string; phone?: string; consent?: string }>({});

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

  function submit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (pending) return;
    const next = {
      name: name.trim().length < 2 ? "Enter your name" : undefined,
      email: emailLookupSchema.safeParse({ email }).success ? undefined : "Enter a valid email address",
      phone: normalizeIndianMobile(phone) ? undefined : "Enter a 10-digit Indian mobile number",
      consent: consent.terms && consent.privacy ? undefined : "Tick both boxes to continue",
    };
    setProblems(next);
    if (next.name || next.email || next.phone || next.consent) return;
    onSubmit({ name: name.trim(), email: email.trim(), phone: phone.trim() });
  }

  function signIn(withEmail?: string): void {
    router.push(loginUrl({ book: true, email: withEmail || (emailLookupSchema.safeParse({ email }).success ? email.trim() : undefined) }));
  }

  function google(): void {
    // An API route that sends the browser on to Google: a full page load, not a client navigation.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/api/auth/google?callbackUrl=${encodeURIComponent(bookingReturnPath())}`);
  }

  const described = (id: string, problem?: string) => problem ? `${id}-error` : undefined;

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className="filter-dialog" onCancel={event => { if (pending) event.preventDefault(); else onClose(); }} onClose={onClose} onClick={event => { if (event.target === event.currentTarget && !pending) onClose(); }}>
      <form className="filter-dialog-panel" onSubmit={submit} noValidate aria-busy={pending}>
        <div className="mx-auto mt-3 h-1 w-9 rounded-full bg-border-strong sm:hidden" aria-hidden="true" />
        <header className="flex items-center justify-between gap-4 border-b border-border-subtle p-4 sm:p-6">
          <div className="min-w-0"><p className="eyebrow">Your details</p><h2 id={titleId} className="mt-1 text-xl font-bold">{title}</h2></div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={pending} className="motion-press flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border-subtle text-text-secondary"><X className="h-5 w-5" aria-hidden="true" /></button>
        </header>
        <div className="space-y-4 overflow-y-auto p-4 sm:p-6">
          <p className="text-sm text-text-secondary">{when} · {venueName}</p>
          <div>
            <label htmlFor={nameId} className="text-sm font-semibold text-white">Your name</label>
            <input id={nameId} type="text" autoComplete="name" required maxLength={128} value={name} onChange={event => { setName(event.target.value); setProblems(current => ({ ...current, name: undefined })); }} placeholder="Full name" aria-invalid={Boolean(problems.name)} aria-describedby={described(nameId, problems.name)} className={inputClass} />
            {problems.name && <p id={`${nameId}-error`} className="mt-1.5 text-xs text-rose-200">{problems.name}</p>}
          </div>
          <div>
            <label htmlFor={emailId} className="text-sm font-semibold text-white">Email</label>
            <input id={emailId} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required maxLength={320} value={email} onChange={event => { setEmail(event.target.value); setProblems(current => ({ ...current, email: undefined })); }} placeholder="you@example.com" aria-invalid={Boolean(problems.email)} aria-describedby={described(emailId, problems.email)} className={inputClass} />
            {problems.email && <p id={`${emailId}-error`} className="mt-1.5 text-xs text-rose-200">{problems.email}</p>}
          </div>
          <div>
            <label htmlFor={phoneId} className="text-sm font-semibold text-white">Mobile number</label>
            <input id={phoneId} type="tel" inputMode="tel" autoComplete="tel" required maxLength={20} value={phone} onChange={event => { setPhone(event.target.value); setProblems(current => ({ ...current, phone: undefined })); }} placeholder="98XXXXXXX" aria-invalid={Boolean(problems.phone)} aria-describedby={described(phoneId, problems.phone)} className={inputClass} />
            {problems.phone && <p id={`${phoneId}-error`} className="mt-1.5 text-xs text-rose-200">{problems.phone}</p>}
          </div>
          <fieldset className="space-y-3" aria-describedby={problems.consent ? `${errorId}-consent` : undefined}>
            <legend className="sr-only">Agreements</legend>
            <label className="flex items-start gap-3 text-sm text-text-secondary">
              <input type="checkbox" required checked={consent.terms} onChange={event => { const terms = event.target.checked; setConsent(current => ({ ...current, terms })); setProblems(current => ({ ...current, consent: undefined })); }} className="size-5 shrink-0 accent-velocity" />
              <span>I agree to the <Link href="/terms" target="_blank" className="text-white underline hover:text-velocity">Terms and Conditions</Link></span>
            </label>
            <label className="flex items-start gap-3 text-sm text-text-secondary">
              <input type="checkbox" required checked={consent.privacy} onChange={event => { const privacy = event.target.checked; setConsent(current => ({ ...current, privacy })); setProblems(current => ({ ...current, consent: undefined })); }} className="size-5 shrink-0 accent-velocity" />
              <span>I have read and agree to the <Link href="/privacy" target="_blank" className="text-white underline hover:text-velocity">Privacy Policy</Link></span>
            </label>
            {problems.consent && <p id={`${errorId}-consent`} className="text-xs text-rose-200">{problems.consent}</p>}
          </fieldset>
          <p className="text-xs text-text-secondary">We’ll make your .fit ID with these details, so you can book without a password. To sign in on another device later, use “Forgot password” to set one.</p>
        </div>
        <div className="filter-dialog-actions flex flex-col gap-3 border-t border-border-subtle p-4 sm:p-6">
          {error && <div id={errorId} role="alert" className="rounded-lg border border-rose-400/60 bg-rose-400/10 max-h-40 overflow-y-auto p-3 text-sm text-rose-200">
            {error.message}
            {error.signInEmail && <button type="button" onClick={() => signIn(error.signInEmail)} className="button-primary mt-3 w-full">Sign in to book</button>}
          </div>}
          <button type="submit" disabled={pending} className="button-primary w-full">
            {pending && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {paid ? "Continue" : "RSVP"}
          </button>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm">
            <button type="button" onClick={google} disabled={pending} className="min-h-11 font-semibold text-text-secondary underline underline-offset-2 hover:text-white">Continue with Google</button>
            <span className="text-text-secondary">Already have a .fit ID? <button type="button" onClick={() => signIn()} disabled={pending} className="min-h-11 font-semibold text-velocity underline underline-offset-2 hover:text-velocity-glow">Sign in</button></span>
          </div>
          <p className="-mt-2 text-center text-xs text-text-secondary">By continuing with Google, you agree to the <Link href="/terms" target="_blank" className="underline hover:text-white">Terms</Link> and <Link href="/privacy" target="_blank" className="underline hover:text-white">Privacy Policy</Link>.</p>
        </div>
      </form>
    </dialog>
  );
}
