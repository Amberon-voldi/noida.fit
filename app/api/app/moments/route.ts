import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMember, requireMemberMutation } from "@/lib/community/api";
import { createMoment, momentsFeed } from "@/lib/community/moments";

export const runtime = "nodejs";

/** My live moments and those of people I follow (24 h), grouped by person, unseen first. */
export async function GET() {
  return handle(async () => jsonOk(await momentsFeed(await requireMember())), "Moments couldn’t be loaded.");
}

/** Drop a moment: `{ clientId, text?, photoUpload?, audioUpload?, audioMs?, lat, lng, accuracyM, placeSlug?, recordingStartedAt?, createdAt?, audience? }`. */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    const { moment, created } = await createMoment(viewer, await readInput(request, z.unknown()));
    return jsonOk({ moment }, created ? 201 : 200);
  }, "Your moment couldn’t be shared.");
}
