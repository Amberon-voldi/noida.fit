import { kudosRoute } from "@/lib/community/subject-routes";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

/** Give kudos (idempotent; not on your own activity). */
export async function POST(request: Request, { params }: Context) {
  return kudosRoute.give(request, "activities", (await params).id);
}

/** Take kudos back (idempotent). */
export async function DELETE(request: Request, { params }: Context) {
  return kudosRoute.remove(request, "activities", (await params).id);
}

/** Who gave kudos, newest first, without anyone either side has blocked. */
export async function GET(request: Request, { params }: Context) {
  return kudosRoute.list(request, "activities", (await params).id);
}
