import { jsonError, jsonOk, readJson, requireMutationUser } from "@/lib/http";
import { finishRun, runSchema } from "@/lib/tournament/game";

export const runtime = "nodejs";

/** `{ ticket, hits, perfects, golds }`: the server scores the run and keeps the member's best. */
export async function POST(request: Request) {
  try {
    const user = await requireMutationUser(request, "court-run-finish", 30);
    return jsonOk(await finishRun(user, await readJson(request, runSchema)));
  } catch (error) { return jsonError(error, "The run could not be saved"); }
}
