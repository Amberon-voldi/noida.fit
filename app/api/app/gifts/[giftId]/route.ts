import { getCurrentAppwriteUser } from "@/lib/appwrite/server";
import { HttpError, jsonError, jsonOk } from "@/lib/http";
import { getGiftView } from "@/lib/services/gifts";

export const runtime = "nodejs";

/** A gift link as the .fit app shows it: the invite, its session, and whether this member can claim it. */
export async function GET(_request: Request, { params }: { params: Promise<{ giftId: string }> }) {
  try {
    const { giftId } = await params;
    const user = await getCurrentAppwriteUser();
    const view = await getGiftView(giftId, user?.$id);
    if (!view) throw new HttpError(404, "GIFT_NOT_FOUND", "That gift link was not found.");
    // As the website's gift page: guest claims (allowGuests, the one-tap preset) and the passes claimed so far.
    return jsonOk({ link: view.link, event: view.event, state: view.state, passes: view.passes });
  } catch (error) {
    return jsonError(error, "This gift couldn’t be loaded. Try again.");
  }
}
