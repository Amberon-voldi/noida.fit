import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMemberMutation } from "@/lib/community/api";
import { report } from "@/lib/community/social";

export const runtime = "nodejs";

/** Report a comment, activity, session post or person to the admin queue (idempotent per subject; 20 a day). */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await report(viewer, await readInput(request, z.unknown())), 201);
  }, "Your report couldn’t be sent. Try again.");
}
