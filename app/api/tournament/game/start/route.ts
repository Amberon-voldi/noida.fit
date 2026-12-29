import { jsonError, jsonOk, requireMutationUser } from "@/lib/http";
import { startRun } from "@/lib/tournament/game";

export const runtime = "nodejs";

/** A signed ticket for one ranked run; `{ ticket: null }` when the member can't get on the board, so they play for fun. */
export async function POST(request: Request) {
  try {
    const user = await requireMutationUser(request, "court-run", 30);
    return jsonOk({ ticket: (await startRun(user.id))?.ticket ?? null });
  } catch (error) { return jsonError(error, "The run could not be started"); }
}
