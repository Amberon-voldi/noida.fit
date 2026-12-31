"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, LoaderCircle, X } from "lucide-react";
import { openOutsideHint } from "@/lib/in-app-browser";
import { normalizeIndianMobile } from "@/lib/phone";
import { openOutside, useInAppBrowser } from "@/components/ui/useInAppBrowser";
import { bookingReturnPath, loginUrl } from "./useParticipation";
import type { QuickDetailsError } from "./useEventBooking";

/** What the email step sends to make the instant account (the agreement is the notice above its button). */
export interface QuickDetailsInput {
  name: string;
  email: string;
  phone: string;
}

interface Props {
  open: boolean;
  /** A paid session goes on to the ticket step; a free one is RSVPed at once. */
  paid: boolean;
  /** A turf slot rather than a ticket. */
  rental?: boolean;
  title: string;
  when: string;
  venueName: string;
  pending: boolean;
  error: QuickDetailsError | null;
  onSubmit: (details: QuickDetailsInput) => void;
  onClose: () => void;
}

const GOOGLE_MARK = <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>;

const inputClass = "mt-1.5 min-h-11 w-full rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5 text-[15px] text-white transition-colors hover:border-border-strong focus:border-velocity focus:outline-none";

/**
 * The booking sheet for someone signed out. One tap: "Continue with Google" comes straight back to the event
 * and the booking carries on (`book=1`). Without Google, "Use email instead" opens name, email and mobile,
 * which make a .fit ID on the spot (no password). Either way, the button sits under "By continuing, you agree
 * to the Terms and the Privacy Policy", which is the agreement, as on the Google sign-in.
 */
/** A quick check before sending; the server validates the email properly. Kept free of zod so event pages stay light. */
const looksLikeEmail = (value: string) => value.trim().length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

export function QuickDetails({ open, paid, rental = false, title, when, venueName, pending, error, onSubmit, onClose }: Props) {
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
  const [withEmail, setWithEmail] = useState(false);
  // Inside Instagram, Facebook and the like, Google sign-in fails or starts from scratch: offer the phone's
  // own browser (one tap there, booking resumes with book=1), and the email form right here.
  const inApp = useInAppBrowser();
  const emailOpen = withEmail || Boolean(inApp);
  const [problems, setProblems] = useState<{ name?: string; email?: string; phone?: string }>({});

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
      email: looksLikeEmail(email) ? undefined : "Enter a valid email address",
      phone: normalizeIndianMobile(phone) ? undefined : "Enter a 10-digit Indian mobile number",
    };
    setProblems(next);
    if (next.name || next.email || next.phone) return;
    onSubmit({ name: name.trim(), email: email.trim(), phone: phone.trim() });
  }

  function signIn(withEmail?: string): void {
    router.push(loginUrl({ book: true, email: withEmail || (looksLikeEmail(email) ? email.trim() : undefined) }));
  }

  function google(): void {
    // An API route that sends the browser on to Google: a full page load, not a client navigation.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/api/auth/google?callbackUrl=${encodeURIComponent(bookingReturnPath())}`);
  }

  function leave(): void {
    if (!inApp) return;
    openOutside(inApp, bookingReturnPath());
  }

  const described = (id: string, problem?: string) => problem ? `${id}-error` : undefined;

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} className="filter-dialog" onCancel={event => { if (pending) event.preventDefault(); else onClose(); }} onClose={onClose} onClick={event => { if (event.target === event.currentTarget && !pending) onClose(); }}>
      <form className="filter-dialog-panel" onSubmit={submit} noValidate aria-busy={pending}>
        <div className="mx-auto mt-3 h-1 w-9 rounded-full bg-border-strong sm:hidden" aria-hidden="true" />
        <header className="flex items-center justify-between gap-4 border-b border-border-subtle p-4 sm:p-6">
          <div className="min-w-0"><p className="eyebrow">{rental ? "Sign in to book" : paid ? "Get your ticket" : "RSVP"}</p><h2 id={titleId} className="mt-1 text-xl font-bold">{title}</h2></div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={pending} className="motion-press flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border-subtle text-text-secondary"><X className="h-5 w-5" aria-hidden="true" /></button>
        </header>
        <div className="space-y-4 overflow-y-auto p-4 sm:p-6">
          <p className="text-sm text-text-secondary">{when} · {venueName}</p>
          {inApp ? <div className="space-y-2 rounded-xl border border-border-subtle bg-surface p-3">
            <button type="button" onClick={leave} disabled={pending} autoFocus className="motion-press flex min-h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-white px-4 py-3 text-base font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-60">
              <ExternalLink className="h-5 w-5" aria-hidden="true" />Open in your browser
            </button>
            <p className="text-center text-xs text-text-secondary">You’re in {inApp.app}’s browser. Google sign-in works in one tap in your phone’s own browser{rental ? ", and you’ll come right back to your slot" : paid ? ", and you’ll land right back on your ticket" : ", and you’ll be RSVPed right away"}.</p>
            <p className="rounded-lg bg-velocity/10 px-3 py-2 text-center text-xs font-medium text-white">Didn’t open? {openOutsideHint(inApp)}</p>
          </div> : <>
          <button type="button" onClick={google} disabled={pending} autoFocus className="motion-press flex min-h-12 w-full items-center justify-center gap-3 rounded-xl bg-white px-4 py-3 text-base font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-60">
            {GOOGLE_MARK}Continue with Google
          </button>
          <p className="text-center text-xs text-text-secondary">{rental ? "You’ll come straight back here to pay." : paid ? "You’ll come straight back here to pick your ticket." : "You’ll come straight back here, RSVPed."}</p>
          {!withEmail && <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm">
            <button type="button" onClick={() => setWithEmail(true)} disabled={pending} className="min-h-11 font-semibold text-text-secondary underline underline-offset-2 hover:text-white">Use email instead</button>
            <span className="text-text-secondary">Have a .fit ID? <button type="button" onClick={() => signIn()} disabled={pending} className="min-h-11 font-semibold text-velocity underline underline-offset-2 hover:text-velocity-glow">Sign in</button></span>
          </div>}
          </>}
          {inApp && <p className="text-center text-sm font-semibold text-white">Or book here with your email</p>}
          {emailOpen && <div className={`space-y-4 ${inApp ? "" : "border-t border-border-subtle pt-4"}`}>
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
            {error && <div id={errorId} role="alert" className="max-h-40 overflow-y-auto rounded-lg border border-rose-400/60 bg-rose-400/10 p-3 text-sm text-rose-200">
              {error.message}
              {error.signInEmail && <button type="button" onClick={() => signIn(error.signInEmail)} className="button-primary mt-3 w-full">Sign in to book</button>}
            </div>}
            <button type="submit" disabled={pending} className="button-primary w-full">
              {pending && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {paid ? "Continue" : "RSVP"}
            </button>
            <p className="text-center text-sm text-text-secondary">Have a .fit ID? <button type="button" onClick={() => signIn()} disabled={pending} className="min-h-11 font-semibold text-velocity underline underline-offset-2 hover:text-velocity-glow">Sign in</button></p>
          </div>}
          <p className="text-center text-xs text-text-secondary">By continuing, you agree to the <Link href="/terms" target="_blank" className="underline hover:text-white">Terms</Link> and <Link href="/privacy" target="_blank" className="underline hover:text-white">Privacy Policy</Link>.</p>
        </div>
      </form>
    </dialog>
  );
}
