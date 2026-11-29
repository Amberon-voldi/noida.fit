import { z } from "zod";
import { jsonError, jsonOk, readJson, requireVerifiedMutationUser } from "@/lib/http";
import { setTicketGift, setTicketPaid } from "@/lib/participation";

export const runtime = "nodejs";

const seat = z.number().int().min(1).max(100_000);
const paymentInputSchema = z.union([
  z.object({ seatNumber: seat, paid: z.boolean() }).strict(),
  z.object({ seatNumber: seat, gift: z.literal(true) }).strict(),
]);

/** The organizer marks a guest's ticket paid (e.g. through the WhatsApp link), still due, or waives it as a gift, by its spot. */
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  try {
    const user = await requireVerifiedMutationUser(request, "organizer-ticket-payment", 120);
    const { eventId } = await params;
    const input = await readJson(request, paymentInputSchema);
    return jsonOk("gift" in input ? await setTicketGift(user, eventId, input.seatNumber) : await setTicketPaid(user, eventId, input.seatNumber, input.paid));
  } catch (error) {
    return jsonError(error, "The ticket could not be updated");
  }
}
