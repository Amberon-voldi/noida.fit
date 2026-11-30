import { getEventBySlug } from "@/lib/data";
import { siteOrigin } from "@/lib/http";
import { storyResponse } from "@/lib/story-response";

export const runtime = "nodejs";

/**
 * The "I'm going" story card for a published event: a 1080×1920 PNG for Instagram and WhatsApp stories.
 * ?name= prints the member's first name and ?seat= their spot number; both are cleaned and optional.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return storyResponse(request, slug, getEventBySlug, siteOrigin(request));
}
