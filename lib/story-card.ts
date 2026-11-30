/** The "I'm going" story card (1080×1920, Instagram/WhatsApp story size): text helpers safe for client and server. */

import { formatDate } from "@/lib/config";
import type { Event } from "@/types/event";

export const STORY_SIZE = { width: 1080, height: 1920 } as const;
export const STORY_NAME_MAX = 24;
const SEAT_MAX = 99_999;

/** The story card's path for an event, with the member's first name and spot when known. */
export function storyPath(slug: string, { name, seat }: { name?: string; seat?: number } = {}): string {
  const query = new URLSearchParams();
  const first = storyName(name);
  if (first) query.set("name", first);
  const spot = storySeat(seat);
  if (spot) query.set("seat", String(spot));
  const search = query.toString();
  return `/event/${encodeURIComponent(slug)}/story${search ? `?${search}` : ""}`;
}

/** A first name to print: the first word, letters and name punctuation only, at most 24 characters. Undefined when nothing usable is left. */
export function storyName(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const first = raw.normalize("NFC").replace(/[^\p{L}\p{M}'’.\- ]+/gu, " ").trim().split(/\s+/)[0] ?? "";
  const cleaned = first.replace(/^[-'’.]+|[-'’]+$/g, "");
  if (!cleaned || !/\p{L}/u.test(cleaned)) return undefined;
  const chars = [...cleaned];
  return chars.length > STORY_NAME_MAX ? chars.slice(0, STORY_NAME_MAX).join("") : cleaned;
}

/** A spot number to print: a whole number from 1 to 99,999, else undefined. */
export function storySeat(raw: string | number | null | undefined): number | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  const text = String(raw).trim();
  if (!/^\d{1,5}$/.test(text)) return undefined;
  const seat = Number(text);
  return seat >= 1 && seat <= SEAT_MAX ? seat : undefined;
}

/** "06:00 AM" → "6:00 AM"; anything else is left as it is. */
export function storyTime(time: string): string {
  return time.trim().replace(/^0(\d:)/, "$1");
}

/** "Sun, 6 Dec · 4:00 PM onwards", or "Sun, 6 Dec · 6:00 AM – 7:30 AM". */
export function storyWhen(event: Pick<Event, "date" | "startTime" | "endTime" | "openEnded">): string {
  const date = formatDate(event.date);
  const start = storyTime(event.startTime);
  const time = event.openEnded || !event.endTime ? `${start} onwards` : `${start} – ${storyTime(event.endTime)}`;
  return date === "Invalid Date" ? time : `${date} · ${time}`;
}

const clip = (text: string, max: number) => {
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text;
};

/** The title as printed and its font size: shorter titles print bigger; very long ones are cut to fit four lines. */
export function storyTitle(title: string): { text: string; size: number } {
  const text = clip(title.replace(/\s+/g, " ").trim(), 90);
  const length = [...text].length;
  const longestWord = Math.max(0, ...text.split(" ").map(word => [...word].length));
  // Each step keeps the title within about four lines of the 920px column, and a single long word on one line.
  let size = length <= 18 ? 112 : length <= 32 ? 96 : length <= 52 ? 80 : length <= 72 ? 68 : 60;
  while (size > 48 && longestWord * size * 0.6 > 920) size -= 4;
  return { text, size };
}

/** "noida.fit/event/<slug>" as printed, shortened when the slug is long. */
export function storyLinkLabel(slug: string): string {
  return clip(`noida.fit/event/${slug}`, 44);
}

/** "Spot #12 · Riya", "Spot #12", "Riya is in", or nothing. */
export function storySpotLabel(name?: string, seat?: number): string | undefined {
  if (seat && name) return `Spot #${seat} · ${name}`;
  if (seat) return `Spot #${seat}`;
  return name ? `${name} is in` : undefined;
}

export { clip as clipStoryText };
