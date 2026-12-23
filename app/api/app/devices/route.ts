import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, readInput, requireMemberMutation } from "@/lib/community/api";
import { registerDevice, removeDevice } from "@/lib/community/notify";

export const runtime = "nodejs";

/** Register this phone's Expo push token. */
export async function POST(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await registerDevice(viewer, await readInput(request, z.unknown())));
  }, "Notifications couldn’t be switched on.");
}

/** Forget it (on sign-out). */
export async function DELETE(request: Request) {
  return handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await removeDevice(viewer, await readInput(request, z.unknown())));
  }, "That didn’t work. Try again.");
}
