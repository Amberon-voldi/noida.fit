import { assertRateLimit, jsonError, jsonOk } from "@/lib/http";
import { quickSignUp } from "@/app/api/auth/_accounts";

export const runtime = "nodejs";

/** The .fit app's booking without a password (quickSignUp), with the session secret returned in the body. */
export async function POST(request: Request) {
  try {
    assertRateLimit(request, "app-auth-quick");
    const { secret, expire } = await quickSignUp(request);
    return jsonOk({ secret, expire });
  } catch (error) {
    return jsonError(error, "Booking is temporarily unavailable. Please try again.");
  }
}
