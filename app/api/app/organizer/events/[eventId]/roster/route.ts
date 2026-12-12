import { handle, requireMember } from "@/lib/community/api";
import { eventRoster } from "@/lib/community/offline";

export const runtime = "nodejs";

/** The guest list for offline scanning, with ETag / If-None-Match. No contact details. */
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  return handle(async () => {
    const { eventId } = await params;
    const viewer = await requireMember();
    const roster = await eventRoster(viewer, eventId);
    const etag = `"${roster.version}"`;
    const headers = { "Cache-Control": "private, no-cache", ETag: etag };
    if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return Response.json(roster, { headers });
  }, "The guest list couldn’t be loaded.");
}
