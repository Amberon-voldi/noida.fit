import "server-only";

import { storyName, storySeat } from "@/lib/story-card";
import { renderStoryImage } from "@/lib/story-image";
import type { Event } from "@/types/event";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "public, max-age=60", "Content-Type": "text/plain; charset=utf-8" } });

/** The story card route's response, with the event lookup passed in so tests can run it without Appwrite. */
export async function storyResponse(request: Request, slug: string, findEvent: (slug: string) => Promise<Event | undefined>, origin: string): Promise<Response> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 120) return notFound();
  const event = await findEvent(slug).catch(() => undefined);
  if (!event) return notFound();
  const query = new URL(request.url).searchParams;
  const png = await renderStoryImage(event, { name: storyName(query.get("name")), seat: storySeat(query.get("seat")) }, origin);
  return new Response(png, { headers: {
    "Content-Type": "image/png",
    "Content-Length": String(png.byteLength),
    // Event details can change; a few minutes is plenty for a burst of shares.
    "Cache-Control": "public, max-age=300, s-maxage=600",
    "Content-Disposition": `inline; filename="noida-fit-${slug}.png"`,
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "X-Robots-Tag": "noindex",
  } });
}
