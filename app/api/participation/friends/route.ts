import { z } from "@/lib/zod";
import { HttpError, jsonError, jsonOk, readJson, requireAuthUser, requireMutationUser, siteOrigin } from "@/lib/http";
import { addFreeFriend, addFriendSchema, listFriends, MAX_FRIENDS, removeFriend, removeFriendSchema } from "@/lib/services/friends";
import { documentIdSchema } from "@/lib/services/participation";

export const runtime = "nodejs";

/** The friends the member is bringing to a session: their guest passes, to share with each friend. */
export async function GET(request: Request) {
  try {
    const user = await requireAuthUser();
    const eventId = documentIdSchema.parse(new URL(request.url).searchParams.get("eventId") ?? "");
    return jsonOk({ friends: await listFriends(user.id, eventId, siteOrigin(request)), max: MAX_FRIENDS });
  } catch (error) {
    if (error instanceof z.ZodError) return jsonError(new HttpError(400, "INVALID_EVENT", "Invalid event"));
    return jsonError(error, "Your friends couldn’t be loaded");
  }
}

/** Adds a friend to a free session the member is going to. Paid sessions add friends at checkout. */
export async function POST(request: Request) {
  try {
    const user = await requireMutationUser(request, "friend-add", 20);
    const input = await readJson(request, addFriendSchema);
    return jsonOk({ friends: await addFreeFriend(user.id, input, null, siteOrigin(request)), max: MAX_FRIENDS });
  } catch (error) {
    return jsonError(error, "Your friend couldn’t be added");
  }
}

/** Takes a friend off a free session: their spot goes back. */
export async function DELETE(request: Request) {
  try {
    const user = await requireMutationUser(request, "friend-remove", 20);
    const input = await readJson(request, removeFriendSchema);
    return jsonOk({ friends: await removeFriend(user.id, input, siteOrigin(request)), max: MAX_FRIENDS });
  } catch (error) {
    return jsonError(error, "Your friend couldn’t be removed");
  }
}
