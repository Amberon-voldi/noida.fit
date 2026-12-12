import { timingSafeEqual } from "node:crypto";
import { HttpError, jsonError, jsonOk } from "@/lib/http";
import { runCommunityJobs } from "@/lib/community/jobs";

export const runtime = "nodejs";

/** Is this the scheduler? It sends `Authorization: Bearer <CRON_SECRET>`; without the secret set, nothing runs. */
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 24) throw new HttpError(503, "CRON_NOT_CONFIGURED", "Set CRON_SECRET to run scheduled jobs");
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Builds session posts that are due (and tells the people checked in), and settles club challenges (lib/community/jobs.ts). */
export async function POST(request: Request) {
  try {
    if (!authorized(request)) throw new HttpError(401, "CRON_UNAUTHORIZED", "Not allowed");
    return jsonOk(await runCommunityJobs());
  } catch (error) {
    return jsonError(error, "Community jobs could not run");
  }
}
