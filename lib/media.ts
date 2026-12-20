/** Uploaded images (in S3, or Appwrite Storage before the move), served by the site at /media/<fileId>. Safe for client and server. */

export const MEDIA_MAX_BYTES = 5 * 1024 * 1024;
/** A voice note: a minute of AAC is well under this. */
export const AUDIO_MAX_BYTES = 3 * 1024 * 1024;
export const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];
/** For <input accept>. SVG is deliberately excluded: it can carry script. */
export const MEDIA_ACCEPT = MEDIA_TYPES.join(",");

const fileId = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/;
export function isMediaFileId(value: string): boolean { return fileId.test(value); }
export function mediaPath(id: string): string { return `/media/${id}`; }
/** Widths the image optimizer accepts (next.config.ts imageSizes + deviceSizes); others are a 400. */
export const OPTIMIZED_WIDTHS = [32, 48, 64, 96, 128, 192, 256, 384, 640, 750, 828, 1080, 1200, 1920, 2048, 3840] as const;

/**
 * A resized copy of an upload through the image optimizer:
 * `/_next/image?url=https%3A%2F%2Fnoida.fit%2Fmedia%2F<id>&w=<w>&q=75`, as WebP when the client accepts it.
 * The source is absolute because the host's optimizer (Amplify) fetches routes like /media as remote images
 * (next.config.ts remotePatterns). `width` is rounded up to the next allowed width. Not an upload path: as is.
 */
export function optimizedMediaUrl(path: string, width: number): string {
  if (!isMediaPath(path)) return path;
  const w = OPTIMIZED_WIDTHS.find(size => size >= width) ?? OPTIMIZED_WIDTHS[OPTIMIZED_WIDTHS.length - 1];
  return `/_next/image?url=${encodeURIComponent(`https://noida.fit${path}`)}&w=${w}&q=75`;
}
/** Exactly /media/<Appwrite file ID>: no query, fragment, extra segments or traversal. */
export function isMediaPath(value: string | undefined): boolean {
  return typeof value === "string" && value.startsWith("/media/") && isMediaFileId(value.slice("/media/".length));
}

/** Identify an image by its first bytes, never by the browser-supplied name or type. */
export function sniffImageType(bytes: Uint8Array): MediaType | null {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  const ascii = (offset: number, text: string) => at(offset, ...[...text].map(char => char.charCodeAt(0)));
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  if (ascii(4, "ftyp") && (ascii(8, "avif") || ascii(8, "avis"))) return "image/avif";
  return null;
}

/** An MPEG-4 audio file (the m4a phones record), by its first bytes: an `ftyp` box with an audio-capable brand. */
export function sniffAudioType(bytes: Uint8Array): "audio/mp4" | null {
  const ascii = (offset: number, text: string) => [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
  if (!ascii(4, "ftyp")) return null;
  const brand = String.fromCharCode(...bytes.slice(8, 12));
  return ["M4A ", "M4B ", "mp41", "mp42", "isom", "iso2", "iso5", "3gp4", "3gp5", "3gp6", "dash"].includes(brand) ? "audio/mp4" : null;
}
