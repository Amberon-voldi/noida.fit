import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMemberMutation } from "@/lib/community/api";
import { personFromCode } from "@/lib/community/social";

export const runtime = "nodejs";

/** Whose .fit card a scanned QR is: `{ code }` → `{ username }`, to open their profile and follow them. */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    const { code } = await readInput(request, z.object({ code: z.string().max(4096) }));
    return jsonOk(await personFromCode(viewer, code));
  }, "That code couldn’t be read.");
}
