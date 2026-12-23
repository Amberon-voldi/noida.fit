"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { RSVP, SavedItem, Membership } from "@/types/platform";

interface ParticipationSnapshot {
  loaded: boolean;
  observedAt: number;
  authenticated: boolean;
  error: string | null;
  rsvps: RSVP[];
  savedItems: SavedItem[];
  memberships: Membership[];
}
const empty: ParticipationSnapshot = { loaded: false, observedAt: 0, authenticated: false, error: null, rsvps: [], savedItems: [], memberships: [] };
let snapshot = empty;
let request: Promise<void> | null = null;
const listeners = new Set<() => void>();
let generation = 0;
const emit = (next: ParticipationSnapshot) => { snapshot = next; listeners.forEach(listener => listener()); };
function resetSession() { generation += 1; request = null; emit(empty); void refreshParticipation(); }
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("noidafit:session", resetSession);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener("noidafit:session", resetSession);
      generation += 1; request = null; snapshot = empty;
    }
  };
}

/** Deduplicate simultaneous card requests; never persist private state to browser storage. */
export function refreshParticipation(): Promise<void> {
  if (request) return request;
  const current = generation;
  request = fetch("/api/participation?view=controls", { credentials: "same-origin", cache: "no-store" })
    .then(async response => {
      if (current !== generation) return;
      if (response.status === 401) { emit({ ...empty, loaded: true, observedAt: Date.now() }); return; }
      if (!response.ok) throw new Error("Your saved items couldn't be loaded. Try again.");
      const data = await response.json() as Pick<ParticipationSnapshot, "rsvps" | "savedItems" | "memberships"> & { signedIn?: boolean };
      if (current !== generation) return;
      if (data.signedIn === false) { emit({ ...empty, loaded: true, observedAt: Date.now() }); return; }
      emit({ rsvps: data.rsvps, savedItems: data.savedItems, memberships: data.memberships, authenticated: true, loaded: true, observedAt: Date.now(), error: null });
    })
    .catch(() => { if (current === generation) emit({ ...empty, loaded: true, observedAt: Date.now(), error: "Account status is temporarily unavailable. Try again." }); })
    .finally(() => { if (current === generation) request = null; });
  return request;
}

export function useParticipation(): ParticipationSnapshot {
  const value = useSyncExternalStore(subscribe, () => snapshot, () => empty);
  useEffect(() => {
    void refreshParticipation();
  }, []);
  return value;
}

/** This page with `book=1` added: an event page opens the booking again once the member is back (useEventBooking). */
export function bookingReturnPath(): string {
  const url = new URL(window.location.href);
  url.searchParams.set("book", "1");
  return url.pathname + url.search;
}

/**
 * The sign-in page, coming back here afterwards. `book`: the sign-in was started from a booking button, so it
 * comes back with `book=1` to carry on booking. `email` prefills the sign-in form.
 */
export function loginUrl({ book = false, email }: { book?: boolean; email?: string } = {}): string {
  const callbackUrl = book ? bookingReturnPath() : window.location.pathname + window.location.search;
  return `/login?callbackUrl=${encodeURIComponent(callbackUrl)}${email ? `&email=${encodeURIComponent(email)}` : ""}`;
}
