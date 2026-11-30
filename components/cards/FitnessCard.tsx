"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Globe2, LockKeyhole, MapPin, Maximize2, QrCode, RefreshCw, RotateCw, X } from "lucide-react";
import type { FitnessProfile } from "@/types/user";
import { getProfileUrl } from "@/components/profile/links";
import { participantQrValue } from "@/lib/check-in-qr";
import { useCheckInPass, type CheckInPassState } from "./useCheckInPass";
import "./fitness-card.css";

export interface FitnessCardProps {
  user: FitnessProfile;
  className?: string;
  showControls?: boolean;
  /** Public sharing controls, kept outside the card button and hidden for private IDs. */
  actions?: ReactNode;
  /** Owner view: the back shows the member's short-lived check-in QR instead of the profile QR. */
  checkIn?: boolean;
  /** Turn the card over once it has appeared, e.g. when opened from a "Check-in QR" action. */
  flipOnMount?: boolean;
}

function memberYear(value: string): string {
  const year = new Date(value).getUTCFullYear();
  return Number.isFinite(year) ? String(year) : "—";
}

const timeFormatter = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** The card's front face. Also used, static, as the account page's card preview. */
export function FitnessCardFront({ user, hidden }: { user: FitnessProfile; hidden?: boolean }) {
  const isPublic = user.visibility === "public";
  // Older DTOs expose only eventsAttended. A deliberate privacy null must not
  // fall through to a different total or become an invented zero.
  const verified = user.stats.verifiedActivities === undefined ? user.stats.eventsAttended : user.stats.verifiedActivities;
  return (
    <span aria-hidden={hidden} className="fitness-card-face fitness-card-front">
      <span className="fitness-card-grid" aria-hidden="true" />
      <span className="fitness-card-heading">
        <Image src="/images/logo.png" alt="NOIDA.FIT" width={112} height={38} className="fitness-card-logo" />
        <span className="fitness-card-type">.fit ID</span>
      </span>
      <span className="fitness-card-identity">
        <span className="fitness-card-member">Community member</span>
        <span className="fitness-card-name">{user.name}</span>
        <span className="fitness-card-handle">@{user.slug}</span>
      </span>
      <span className="fitness-card-footer">
        <span className="fitness-card-facts">
          <span className="fitness-card-fact">
            <span className="fitness-card-value">{verified === null ? "—" : verified}</span>
            <span className="fitness-card-label">Verified sessions{verified === null && <span className="fitness-card-not-shared">Not shared</span>}</span>
          </span>
          <span className="fitness-card-fact">
            <span className="fitness-card-value">{memberYear(user.joinedAt)}</span>
            <span className="fitness-card-label">Member since</span>
          </span>
        </span>
        <span className="fitness-card-location">
          {user.city && <span className="fitness-card-city"><MapPin size={13} aria-hidden="true" /><span>{user.city}</span></span>}
          <span className="fitness-card-visibility">{isPublic ? <Globe2 size={12} aria-hidden="true" /> : <LockKeyhole size={12} aria-hidden="true" />}{isPublic ? "Public profile" : "Private profile"}</span>
        </span>
      </span>
    </span>
  );
}

function CheckInBack({ state, qrRef }: { state: CheckInPassState; qrRef: RefObject<HTMLSpanElement | null> }) {
  const ready = state.status === "ready";
  return (
    <span className="fitness-card-qr-layout">
      <span ref={qrRef} className={`fitness-card-qr-wrap${ready ? "" : " fitness-card-qr-placeholder"}`}>
        {ready
          ? <QRCodeSVG value={participantQrValue(state.pass.token)} size={200} marginSize={2} level="M" bgColor="#ffffff" fgColor="#090a0f" role="img" aria-label="Your participant check-in QR code" />
          : <QrCode size={40} aria-hidden="true" />}
      </span>
      <span className="fitness-card-qr-copy">
        <span className="fitness-card-qr-title">Check-in QR</span>
        {state.status === "ready" && <>
          <span className="fitness-card-qr-text">Show this to the organizer at the session.</span>
          <span className="fitness-card-qr-meta">Valid until <time dateTime={state.pass.expiresAt}>{timeFormatter.format(new Date(state.pass.expiresAt))}</time></span>
          <span className="fitness-card-qr-hint"><Maximize2 aria-hidden="true" />Tap the QR to enlarge</span>
        </>}
        {(state.status === "idle" || state.status === "loading") && <span className="fitness-card-qr-text" role="status">Getting your QR…</span>}
        {state.status === "expired" && <span className="fitness-card-qr-text" role="status">This QR expired. Refresh it before the organizer scans.</span>}
        {state.status === "error" && <span className="fitness-card-qr-text" role="status">{state.message}</span>}
      </span>
    </span>
  );
}

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The card's QR, enlarged to fill the screen so a scanner reads it easily on a small phone. Any tap closes it. */
function QrZoom({ value, label, title, meta, originRef, onClose }: { value: string; label: string; title: string; meta?: ReactNode; originRef: RefObject<HTMLSpanElement | null>; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const codeRef = useRef<HTMLSpanElement>(null);
  const closing = useRef(false);

  // Grow from, and shrink back to, the QR on the card.
  const fromCard = () => {
    const origin = originRef.current?.getBoundingClientRect();
    const target = codeRef.current?.getBoundingClientRect();
    if (!origin?.width || !target?.width) return "scale(.6)";
    return `translate(${origin.left + origin.width / 2 - (target.left + target.width / 2)}px, ${origin.top + origin.height / 2 - (target.top + target.height / 2)}px) scale(${origin.width / target.width})`;
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    if (!prefersReducedMotion()) {
      codeRef.current?.animate([{ transform: fromCard() }, { transform: "none" }], { duration: 340, easing: "cubic-bezier(.16,1,.3,1)" });
      dialog.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    }
    return () => { if (dialog.open) dialog.close(); };
    // Runs once per opening; originRef is read at animation time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function close() {
    if (closing.current) return;
    closing.current = true;
    const dialog = dialogRef.current;
    if (dialog && codeRef.current && !prefersReducedMotion()) {
      const travel = codeRef.current.animate([{ transform: "none" }, { transform: fromCard() }], { duration: 230, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" });
      dialog.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 230, easing: "ease-in", fill: "forwards" });
      try { await travel.finished; } catch { /* Unmounted mid-travel. */ }
    }
    if (dialog?.open) dialog.close();
    onClose();
  }

  // Nested in the .fit ID dialog: keep its taps, Escape and Tab handling out of the card's dialog.
  return (
    <dialog ref={dialogRef} className="qr-zoom" aria-label={label}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); void close(); }}
      onClose={event => { event.stopPropagation(); onClose(); }}
      onClick={event => { event.stopPropagation(); void close(); }}
      onKeyDown={event => { if (event.key === "Tab") { event.preventDefault(); event.stopPropagation(); } }}>
      <button type="button" className="qr-zoom-close" aria-label="Close enlarged QR" autoFocus><X size={20} aria-hidden="true" /></button>
      <span className="qr-zoom-layout">
        <span ref={codeRef} className="qr-zoom-code">
          <QRCodeSVG value={value} size={560} marginSize={4} level="M" bgColor="#ffffff" fgColor="#090a0f" role="img" aria-label={label} />
        </span>
        <span className="qr-zoom-title">{title}</span>
        {meta}
        <span className="qr-zoom-hint">Tap anywhere to close</span>
      </span>
    </dialog>
  );
}

export function FitnessCard({ user, className = "", showControls = true, actions, checkIn = false, flipOnMount = false }: FitnessCardProps) {
  const [flipped, setFlipped] = useState(false);
  const id = useId();
  const isPublic = user.visibility === "public";
  const profileUrl = getProfileUrl(user.slug);
  const publicActions = isPublic ? actions : null;
  const pass = useCheckInPass(checkIn && flipped);
  const controlLabel = flipped ? "Show front" : checkIn ? "Show check-in QR" : isPublic ? "Show profile QR" : "Card details";
  const qrRef = useRef<HTMLSpanElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const toggle = () => setFlipped(value => !value);
  // The back's QR can be enlarged once it is showing a scannable code.
  const zoomValue = !flipped ? null : checkIn ? pass.state.status === "ready" ? participantQrValue(pass.state.pass.token) : null : isPublic ? profileUrl : null;
  const zoomable = zoomValue !== null;
  const openZoom = (from: HTMLElement) => { returnFocus.current = from; setZoomed(true); };
  const closeZoom = () => setZoomed(false);
  // Once the enlarged view has closed (by a tap, Escape, or an expiring pass), focus goes back where it came from.
  const wasZoomed = useRef(false);
  useEffect(() => {
    if (wasZoomed.current && !zoomed) returnFocus.current?.focus({ preventScroll: true });
    wasZoomed.current = zoomed;
  }, [zoomed]);
  // A tap on the QR enlarges it; a tap anywhere else on the card turns it over, as before.
  // Keyboard presses (detail 0) always turn the card; the Enlarge QR control covers the keyboard.
  const onCardClick = (event: MouseEvent<HTMLButtonElement>) => {
    const qr = qrRef.current?.getBoundingClientRect();
    if (zoomable && event.detail > 0 && qr && event.clientX >= qr.left && event.clientX <= qr.right && event.clientY >= qr.top && event.clientY <= qr.bottom) {
      openZoom(event.currentTarget);
      return;
    }
    toggle();
  };
  const canRefresh = checkIn && flipped && (pass.state.status === "expired" || pass.state.status === "error");

  useEffect(() => {
    if (!flipOnMount) return;
    // Let the card land first so the turn reads as a flip, not a jump.
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timeout = window.setTimeout(() => setFlipped(true), reduced ? 0 : 420);
    return () => window.clearTimeout(timeout);
  }, [flipOnMount]);

  // An expired or failed pass is no longer scannable: drop the enlarged view with it.
  if (zoomed && !zoomable) setZoomed(false);

  return (
    <div className={`fitness-id-wrap ${className}`} data-fitness-id>
      <button
        type="button"
        id={id}
        onClick={onCardClick}
        aria-pressed={flipped}
        aria-label={`.fit ID for ${user.name}. ${flipped ? "Back" : "Front"} of card. ${controlLabel}.`}
        className="fitness-card"
      >
        <span className="fitness-card-body" style={{ transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)" }}>
          <FitnessCardFront user={user} hidden={flipped} />

          <span aria-hidden={!flipped} className="fitness-card-face fitness-card-back" style={{ transform: "rotateY(180deg)" }}>
            {checkIn ? <CheckInBack state={pass.state} qrRef={qrRef} /> : isPublic ? (
              <span className="fitness-card-qr-layout fitness-card-profile-qr">
                <span ref={qrRef} className="fitness-card-qr-wrap">
                  <QRCodeSVG value={profileUrl} size={200} marginSize={4} bgColor="#ffffff" fgColor="#090a0f" role="img" aria-label={`Public profile QR code for @${user.slug}`} />
                </span>
                <span className="fitness-card-qr-copy">
                  <span className="fitness-card-qr-title">Profile QR</span>
                  <span className="fitness-card-qr-text">Scan to open public profile</span>
                  <span className="fitness-card-back-handle">@{user.slug}</span>
                  <span className="fitness-card-qr-meta">A profile link, not an entry or check-in pass.</span>
                  <span className="fitness-card-qr-hint"><Maximize2 aria-hidden="true" />Tap the QR to enlarge</span>
                </span>
              </span>
            ) : (
              <span className="fitness-card-private">
                <LockKeyhole size={22} aria-hidden="true" />
                <span className="fitness-card-private-title">Your profile is private</span>
                <span>Only you can see this ID. Public sharing and a profile QR are off until you make your profile public in settings.</span>
              </span>
            )}
            <span className="fitness-card-number">ID · {user.cardNumber}</span>
          </span>
        </span>
      </button>
      {(showControls || publicActions || canRefresh) && (
        <div className={`fitness-card-controls${showControls && publicActions ? " fitness-card-controls-with-actions" : ""}`}>
          {showControls && <button type="button" onClick={toggle} aria-controls={id} aria-pressed={flipped} className="fitness-card-control">{flipped ? <RotateCw size={16} aria-hidden="true" /> : checkIn || isPublic ? <QrCode size={16} aria-hidden="true" /> : <LockKeyhole size={16} aria-hidden="true" />}{controlLabel}</button>}
          {showControls && zoomable && <button type="button" onClick={event => openZoom(event.currentTarget)} aria-haspopup="dialog" className="fitness-card-control"><Maximize2 size={16} aria-hidden="true" />Enlarge QR</button>}
          {publicActions}
          {canRefresh && <button type="button" onClick={() => void pass.refresh()} className="fitness-card-control fitness-card-refresh"><RefreshCw size={16} aria-hidden="true" />Refresh QR</button>}
        </div>
      )}
      {zoomed && zoomValue && <QrZoom value={zoomValue} originRef={qrRef} onClose={closeZoom}
        label={checkIn ? "Your participant check-in QR code, enlarged" : `Public profile QR code for @${user.slug}, enlarged`}
        title={checkIn ? "Check-in QR" : `@${user.slug}`}
        meta={checkIn && pass.state.status === "ready" ? <span className="qr-zoom-meta">Valid until <time dateTime={pass.state.pass.expiresAt}>{timeFormatter.format(new Date(pass.state.pass.expiresAt))}</time></span> : <span className="qr-zoom-meta">Profile link, not a check-in pass</span>} />}
      {checkIn && flipped && pass.state.status === "ready" && <p className="fitness-card-fallback"><Link href="/check-in">Organizer can’t scan? Use the code instead</Link></p>}
    </div>
  );
}
