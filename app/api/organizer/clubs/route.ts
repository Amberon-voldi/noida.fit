import { registerClub } from "@/lib/services/organizer-clubs";
import { jsonError, jsonOk, readJson, requireVerifiedMutationUser } from "@/lib/http";
import { z } from "@/lib/zod";

export const runtime = "nodejs";

/** Register a club: saved as a draft with the caller as its organizer, public once the team approves it. */
export async function POST(request: Request) {
  try {
    const user = await requireVerifiedMutationUser(request, "organizer-club-register", 5);
    const { club } = await readJson(request, z.object({ club: z.unknown() }).strict(), 32_768);
    return jsonOk(await registerClub(user, club));
  } catch (error) {
    return jsonError(error, "The club could not be registered");
  }
}
