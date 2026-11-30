"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, LoaderCircle, X } from "lucide-react";
import { MEDIA_ACCEPT, MEDIA_MAX_BYTES } from "@/lib/media";

const MAX_PHOTOS = 24;

/** The organizer's photos for a session's recap: shown on the event page once it has ended. */
export function RecapPhotos({ eventId, slug, initial }: { eventId: string; slug: string; initial: string[] }) {
  const router = useRouter();
  const [photos, setPhotos] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(next: string[]): Promise<void> {
    const response = await fetch(`/api/organizer/events/${encodeURIComponent(eventId)}/recap`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ photos: next }) });
    const data = await response.json().catch(() => null) as { photos?: string[]; error?: string } | null;
    if (!response.ok || !data?.photos) throw new Error(data?.error || "The photos didn’t save. Try again.");
    setPhotos(data.photos);
    router.refresh();
  }

  async function upload(files: FileList | null): Promise<void> {
    if (!files?.length || busy) return;
    setBusy(true); setError("");
    try {
      const added: string[] = [];
      for (const file of [...files].slice(0, MAX_PHOTOS - photos.length)) {
        if (file.size > MEDIA_MAX_BYTES) { setError("Each photo must be 5 MB or smaller; bigger ones were skipped."); continue; }
        const form = new FormData();
        form.set("file", file);
        const response = await fetch("/api/organizer/media", { method: "POST", credentials: "include", body: form });
        const data = await response.json().catch(() => null) as { media?: { path?: string }; error?: string } | null;
        if (!response.ok || !data?.media?.path) throw new Error(data?.error || "A photo couldn’t be uploaded.");
        added.push(data.media.path);
      }
      if (added.length) await save([...photos, ...added]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The photos couldn’t be uploaded.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(photo: string): Promise<void> {
    setBusy(true); setError("");
    try { await save(photos.filter(item => item !== photo)); } catch (reason) { setError(reason instanceof Error ? reason.message : "That didn’t work."); } finally { setBusy(false); }
  }

  return <section aria-labelledby="recap-photos-heading" className="rounded-xl border border-border-subtle bg-surface p-5">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="recap-photos-heading" className="text-lg font-bold text-white">Recap photos</h2>
      <a href={`/event/${slug}`} className="text-xs font-semibold text-velocity">See the recap</a>
    </div>
    <p className="mt-1 text-xs text-text-secondary">Shown on the event page after it ends. Up to {MAX_PHOTOS}; the first is the big one.</p>
    {photos.length > 0 && <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
      {photos.map(photo => <li key={photo} className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element -- the organizer's own upload */}
        <img src={`${photo}/share`} alt="" className="aspect-square w-full rounded-lg object-cover" />
        <button type="button" onClick={() => remove(photo)} disabled={busy} aria-label="Remove this photo" className="absolute right-1 top-1 flex size-7 items-center justify-center rounded-full bg-black/70 text-white"><X size={14} aria-hidden="true" /></button>
      </li>)}
    </ul>}
    {photos.length < MAX_PHOTOS && <label className={`button-secondary mt-3 inline-flex cursor-pointer items-center gap-2 ${busy ? "pointer-events-none opacity-60" : ""}`}>
      <input type="file" accept={MEDIA_ACCEPT} multiple className="sr-only" onChange={change => { const files = change.target.files; void upload(files); change.target.value = ""; }} />
      {busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <ImagePlus size={16} aria-hidden="true" />}Add photos
    </label>}
    {error && <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p>}
  </section>;
}
