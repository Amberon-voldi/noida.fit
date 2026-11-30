import { getEventBySlug } from "@/lib/data";
import { assertRateLimit, HttpError, siteOrigin } from "@/lib/http";
import { storyResponse } from "@/lib/story-response";

export const runtime = "nodejs";

/**
 * The "I'm going" story card for a published event: a 1080×1920 PNG for Instagram and WhatsApp stories.
 * ?name= prints the member's first name and ?seat= their spot number; both are cleaned and optional.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // Each new ?name= renders a fresh image: cap it per visitor so the card can't be used to burn CPU.
  try { assertRateLimit(request, "story-card", undefined, 60); } catch (error) {
    if (error instanceof HttpError) return new Response("Too many story cards. Try again in a few minutes.", { status: 429, headers: { "Retry-After": String(error.retryAfter ?? 600), "Cache-Control": "no-store" } });
    throw error;
  }
  return storyResponse(request, slug, getEventBySlug, siteOrigin(request));
}
