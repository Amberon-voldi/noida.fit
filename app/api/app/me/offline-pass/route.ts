import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMemberMutation } from "@/lib/community/api";
import { issueOfflinePass, revokeOfflinePasses } from "@/lib/community/offline";

export const runtime = "nodejs";

/** A long-lived, Ed25519-signed offline .fit pass bound to this install's device key (10 a day). */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await issueOfflinePass(viewer, await readInput(request, z.unknown())));
  }, "Your offline pass couldn’t be made. Your usual QR still works.");
}

/** Revoke one pass (`{ jti }`) or all of mine (no body). */
export async function DELETE(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await revokeOfflinePasses(viewer, await readInput(request, z.unknown(), 8192, { optional: true })));
  }, "Your offline pass couldn’t be switched off. Try again.");
}
