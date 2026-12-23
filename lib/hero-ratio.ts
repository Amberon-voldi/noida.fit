import "server-only";

import { readPublicMedia } from "@/lib/admin/media";
import { imageDimensions } from "@/lib/image-dimensions";
import { isMediaPath } from "@/lib/media";

/** Upload IDs are never reused, so a measured shape never goes stale. Bounded so it can't grow forever. */
const ratios = new Map<string, number | null>();
const MAX_ENTRIES = 500;

/**
 * Width ÷ height of an uploaded banner, so a page can show it whole at its own shape. Null for anything that
 * isn't an upload, can't be read in time, or can't be measured: the page keeps its usual cropped banner.
 */
export async function heroAspectRatio(src: string | undefined, timeoutMs = 2500): Promise<number | null> {
  if (!src || !isMediaPath(src)) return null;
  const id = src.slice("/media/".length);
  if (ratios.has(id)) return ratios.get(id) ?? null;
  const measure = readPublicMedia(id).then(media => {
    const size = media ? imageDimensions(new Uint8Array(media.bytes)) : null;
    const ratio = size ? Math.round((size.width / size.height) * 10_000) / 10_000 : null;
    if (ratios.size >= MAX_ENTRIES) ratios.delete(ratios.keys().next().value as string);
    ratios.set(id, ratio);
    return ratio;
  });
  // A slow read never holds the page: the banner falls back to the crop this once, and the next view has the shape.
  const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs).unref?.());
  return Promise.race([measure.catch(() => null), timeout]);
}
