import { z } from "@/lib/zod";
import { checkInParticipant, checkInInputSchema } from "@/lib/participation";
import { checkInGuest, guestCheckInInputSchema } from "@/lib/services/gifts";
import { checkInWithPass, passCheckInSchema } from "@/lib/community/offline";
import { jsonError, jsonOk, readJson, requireVerifiedMutationUser } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    // Event-scoped authorization is rechecked in the service; a participant cannot self-check in.
    const operator = await requireVerifiedMutationUser(request, "organizer-check-in", 1200);
    // A member's .fit ID check-in QR, or a guest pass from a gift link claimed without an account.
    // Or the offline .fit pass (NF-PASS, lib/community/offline.ts), scanned while online.
    const input = await readJson(request, z.union([checkInInputSchema, guestCheckInInputSchema, passCheckInSchema]));
    if ("pass" in input) return jsonOk({ checkedIn: true, ...await checkInWithPass(operator, input) });
    // `register` (a walk-in on a session taking late sign-ups) and `collected` (payment taken in hand) are desk actions.
    return jsonOk({ checkedIn: true, ...("guestPass" in input
      ? await checkInGuest(operator, input.eventId, input.guestPass, input.collected)
      : await checkInParticipant(operator, input.eventId, input.token, { register: input.register, gift: input.gift, collected: input.collected })) });
  } catch (error) {
    return jsonError(error, "Participant check-in could not be completed");
  }
}
