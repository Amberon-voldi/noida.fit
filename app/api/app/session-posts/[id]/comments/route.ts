import { commentsRoute } from "@/lib/community/subject-routes";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

/** Comments, oldest first. */
export async function GET(request: Request, { params }: Context) {
  return commentsRoute.list(request, "session-posts", (await params).id);
}

/** Comment (1–500 characters, idempotent on clientId, 10 a minute, moderated). */
export async function POST(request: Request, { params }: Context) {
  return commentsRoute.post(request, "session-posts", (await params).id);
}
