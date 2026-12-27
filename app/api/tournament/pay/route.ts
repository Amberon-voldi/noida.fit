import { z } from "@/lib/zod";
import { jsonError, jsonOk, readJson, requireMutationUser, siteOrigin } from "@/lib/http";
import { registrationIdSchema, resumePayment } from "@/lib/tournament/service";

export const runtime = "nodejs";

/** `{ id }`: PayU's form for the member's own unpaid registration. */
export async function POST(request: Request) {
  try {
    const user = await requireMutationUser(request, "tournament-pay", 10);
    const { id } = await readJson(request, z.object({ id: registrationIdSchema }).strict());
    return jsonOk(await resumePayment(user, id, siteOrigin(request)));
  } catch (error) { return jsonError(error, "Payment could not be started"); }
}
