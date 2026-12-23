import { z } from "@/lib/zod";
import { jsonError, jsonOk, readJson, requireVerifiedMutationUser } from "@/lib/http";
import { checkInBySeat } from "@/lib/participation";

export const runtime = "nodejs";

/** Checks in a guest from the guest list by their spot, for someone who can't show a QR. Organizers and admins only. */
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const user = await requireVerifiedMutationUser(request, "organizer-check-in", 1200);
    const { eventId } = await params;
    const { seatNumber } = await readJson(request, z.object({ seatNumber: z.number().int().min(1).max(100_000) }).strict());
    return jsonOk({ checkedIn: true, ...(await checkInBySeat(user, eventId, seatNumber)) });
  } catch (error) {
    return jsonError(error, "Check-in could not be completed");
  }
}
