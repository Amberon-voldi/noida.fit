import { requireAdminMutationUser } from "@/lib/admin/auth";
import { jsonError, jsonOk, readJson } from "@/lib/http";
import { createEventSchema, createTournamentEvent } from "@/lib/tournament/event";
import { syncPaidSeats } from "@/lib/tournament/service";

export const runtime = "nodejs";

/** Creates the tournament's event, then seats everyone who has already paid. */
export async function POST(request: Request) {
  try {
    const user = await requireAdminMutationUser(request, "tournament-event");
    await createTournamentEvent(user, await readJson(request, createEventSchema));
    return jsonOk({ seats: await syncPaidSeats().catch(() => null) }, 201);
  } catch (error) { return jsonError(error, "The event could not be created"); }
}
