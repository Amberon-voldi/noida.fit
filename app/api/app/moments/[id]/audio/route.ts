import { handle, requireMember } from "@/lib/community/api";
import { momentMedia } from "@/lib/community/moments";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

/** A moment's audio, only for someone who may see the moment. Never cached by shared caches. */
export async function GET(_request: Request, { params }: Context) {
  return handle(async () => {
    const media = await momentMedia(await requireMember(), (await params).id, "audio");
    return new Response(media.bytes, { headers: {
      "Content-Type": media.type, "Content-Length": String(media.bytes.byteLength), "Cache-Control": "private, max-age=86400",
      "Content-Disposition": "inline", "Content-Security-Policy": "default-src 'none'; sandbox", "X-Content-Type-Options": "nosniff",
    } });
  }, "This moment couldn’t be loaded.");
}
