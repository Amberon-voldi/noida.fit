import { z } from "@/lib/zod";
import { jsonError, jsonOk, readJson, requireMutationUser } from "@/lib/http";
import { quoteRegistrationCode } from "@/lib/tournament/service";

export const runtime = "nodejs";

/** `{ code }`: what a discount code takes off. Changes nothing. Rate-limited so codes can't be guessed. */
export async function POST(request: Request) {
  try {
    const user = await requireMutationUser(request, "ticket-coupon", 10);
    const { code } = await readJson(request, z.object({ code: z.string().trim().min(1).max(40) }).strict());
    return jsonOk(await quoteRegistrationCode(user.id, code));
  } catch (error) { return jsonError(error, "The discount code could not be checked"); }
}
