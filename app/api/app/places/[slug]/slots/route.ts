import { getPlaceBySlug } from "@/lib/data";
import { assertRateLimit, assertSameOrigin, HttpError, jsonError, jsonOk, readJson } from "@/lib/http";
import { getTurfDays, openTurfSlot } from "@/lib/services/turf";
import { z } from "@/lib/zod";

export const runtime = "nodejs";
type Context = { params: Promise<{ slug: string }> };

const slotSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), start: z.string().regex(/^\d{2}:\d{2}$/) }).strict();

/** The venue's turf slots for the next two weeks; `days` is null when its turf isn't for hire. */
export async function GET(_request: Request, { params }: Context) {
  try {
    const place = await getPlaceBySlug((await params).slug);
    if (!place) throw new HttpError(404, "PLACE_NOT_FOUND", "That place was not found.");
    return jsonOk({ days: await getTurfDays(place) });
  } catch (error) { return jsonError(error, "The slots couldn’t be loaded. Try again."); }
}

/** Opens one slot and returns the slug of the event it is booked and paid on. No account needed until then. */
export async function POST(request: Request, { params }: Context) {
  try {
    assertSameOrigin(request);
    assertRateLimit(request, "turf-slot", undefined, 20);
    const { date, start } = await readJson(request, slotSchema, 256);
    return jsonOk(await openTurfSlot((await params).slug, date, start));
  } catch (error) { return jsonError(error, "That slot couldn’t be opened. Try again."); }
}
