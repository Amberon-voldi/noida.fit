"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { LoaderCircle, Plus, Share2, X } from "lucide-react";
import { normalizeIndianMobile } from "@/lib/phone";

/** A friend's guest pass, as GET /api/participation/friends lists it (lib/services/friends.ts FriendPass). */
interface FriendPass {
  id: string;
  name: string;
  phoneEnd: string;
  seatNumber?: number;
  state: "valid" | "checked-in" | "ended" | "cancelled" | "void" | "pending";
  url: string;
}

interface FriendsResponse { friends?: FriendPass[]; max?: number; error?: string; code?: string }

const STATE_LABELS: Record<FriendPass["state"], string> = {
  valid: "Pass ready",
  "checked-in": "Checked in",
  ended: "Ended",
  cancelled: "Cancelled",
  void: "Not valid",
  pending: "Waiting for payment",
};

const inputClass = "min-h-11 w-full rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5 text-[15px] text-white transition-colors hover:border-border-strong focus:border-velocity focus:outline-none";

/**
 * "Your friends" once the member is booked: each friend's pass with its state and a Share button. At a free
 * session friends can be added (up to the limit) and removed here; at a paid one they're added at checkout.
 * Hidden when bringing friends isn't switched on.
 */
export function FriendsPanel({ eventId, title, free, refreshKey }: { eventId: string; title: string; free: boolean; refreshKey?: string | number }) {
  const formId = useId();
  const [friends, setFriends] = useState<FriendPass[] | null>(null);
  const [max, setMax] = useState(5);
  const [hidden, setHidden] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const apply = useCallback((response: Response, data: FriendsResponse | null): boolean => {
    if (data?.code === "FRIENDS_NOT_CONFIGURED") { setHidden(true); return false; }
    if (!response.ok || !Array.isArray(data?.friends)) { setError(data?.error || "Your friends couldn’t be updated. Try again."); return false; }
    setFriends(data.friends);
    if (typeof data.max === "number") setMax(data.max);
    return true;
  }, []);

  useEffect(() => {
    let live = true;
    fetch(`/api/participation/friends?eventId=${encodeURIComponent(eventId)}`, { credentials: "same-origin", cache: "no-store" })
      .then(async response => {
        const data = await response.json().catch(() => null) as FriendsResponse | null;
        if (!live) return;
        if (!response.ok) { setHidden(true); return; }
        apply(response, data);
      })
      .catch(() => { if (live) setHidden(true); });
    return () => { live = false; };
  }, [eventId, refreshKey, apply]);

  useEffect(() => {
    if (!confirmRemove) return;
    const timeout = window.setTimeout(() => setConfirmRemove(null), 4000);
    return () => window.clearTimeout(timeout);
  }, [confirmRemove]);

  async function send(method: "POST" | "DELETE", body: Record<string, string>, key: string): Promise<boolean> {
    setBusy(key);
    setError(null);
    try {
      const response = await fetch("/api/participation/friends", {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId, ...body }),
      });
      const data = await response.json().catch(() => null) as FriendsResponse | null;
      return apply(response, data);
    } catch {
      setError("We couldn’t reach noida.fit. Check your connection and try again.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function add(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    if (name.trim().length < 2) { setError("Enter your friend’s name"); return; }
    if (!normalizeIndianMobile(phone)) { setError("Enter their 10-digit Indian mobile number"); return; }
    if (await send("POST", { name: name.trim(), phone: phone.trim() }, "add")) {
      setNotice(`${name.trim()} is in. Share their pass with them.`);
      setName(""); setPhone(""); setAdding(false);
    }
  }

  async function remove(pass: FriendPass): Promise<void> {
    if (confirmRemove !== pass.id) { setConfirmRemove(pass.id); return; }
    setConfirmRemove(null);
    if (await send("DELETE", { passId: pass.id }, pass.id)) setNotice(`${pass.name}’s spot was given back`);
  }

  async function share(pass: FriendPass): Promise<void> {
    const text = `Here’s your pass for ${title}: ${pass.url}`;
    try {
      if (navigator.share) { await navigator.share({ title, text }); return; }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  }

  if (hidden || !friends) return null;
  // At a paid session friends are added at checkout: nothing to show without any.
  if (!free && !friends.length) return null;
  const canAdd = free && friends.filter(pass => pass.state !== "cancelled" && pass.state !== "void").length < max;

  return (
    <section aria-label="Your friends" className="space-y-3 rounded-xl border border-border-subtle p-3">
      <div>
        <h3 className="text-sm font-semibold text-white">{friends.length ? "Your friends" : "Bring friends"}</h3>
        {!friends.length && <p className="mt-0.5 text-xs text-text-secondary">Add up to {max} friends. Each gets their own pass with a QR code.</p>}
      </div>
      {friends.length > 0 && <ul className="space-y-2">
        {friends.map(pass => <li key={pass.id} className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">{pass.name}</p>
            <p className="truncate text-xs text-text-secondary">
              <span className={pass.state === "valid" || pass.state === "checked-in" ? "text-velocity" : undefined}>{STATE_LABELS[pass.state] ?? pass.state}</span>
              {pass.seatNumber ? ` · Spot #${pass.seatNumber}` : ""} · ••{pass.phoneEnd}
            </p>
          </div>
          {pass.state !== "cancelled" && pass.state !== "void" && pass.state !== "pending" && <button type="button" onClick={() => void share(pass)} className="motion-press inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-xs font-semibold text-white hover:border-velocity" aria-label={`Share ${pass.name}’s pass`}><Share2 className="h-3.5 w-3.5" aria-hidden="true" />Share</button>}
          {free && <button type="button" onClick={() => void remove(pass)} disabled={Boolean(busy)} aria-label={confirmRemove === pass.id ? `Tap again to remove ${pass.name}` : `Remove ${pass.name}`} className={`motion-press inline-flex min-h-11 items-center justify-center rounded-lg border px-2.5 text-xs font-semibold ${confirmRemove === pass.id ? "border-rose-400 bg-rose-500/15 text-rose-200" : "border-border-subtle text-text-secondary hover:text-white"}`}>
            {busy === pass.id ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : confirmRemove === pass.id ? "Remove?" : <X className="h-4 w-4" aria-hidden="true" />}
          </button>}
        </li>)}
      </ul>}
      {canAdd && (adding
        ? <form onSubmit={event => void add(event)} noValidate className="space-y-2" aria-labelledby={`${formId}-legend`}>
            <p id={`${formId}-legend`} className="sr-only">Add a friend</p>
            <input type="text" autoComplete="off" maxLength={80} value={name} onChange={event => { setName(event.target.value); setError(null); }} placeholder="Friend’s name" aria-label="Friend’s name" autoFocus className={inputClass} />
            <input type="tel" inputMode="tel" autoComplete="off" maxLength={20} value={phone} onChange={event => { setPhone(event.target.value); setError(null); }} placeholder="Their mobile number" aria-label="Friend’s mobile number" className={inputClass} />
            <div className="flex gap-2">
              <button type="button" onClick={() => { setAdding(false); setError(null); }} className="button-secondary">Cancel</button>
              <button type="submit" disabled={busy === "add"} className="button-primary flex-1">{busy === "add" && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />}Add friend</button>
            </div>
          </form>
        : <button type="button" onClick={() => { setAdding(true); setNotice(null); }} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-velocity hover:text-velocity-glow"><Plus className="h-4 w-4" aria-hidden="true" />Add a friend</button>)}
      {error && <p role="alert" className="text-xs text-rose-200">{error}</p>}
      {notice && !error && <p role="status" className="text-xs text-velocity">{notice}</p>}
    </section>
  );
}
