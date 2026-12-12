import { jsonOk } from "@/lib/http";
import { handle } from "@/lib/community/api";
import { mapView } from "@/lib/community/map";

export const runtime = "nodejs";

/** `?bounds=south,west,north,east&from=&to=&category=`: places, upcoming sessions and clubs in view. */
export async function GET(request: Request) {
  return handle(async () => {
    const response = jsonOk(await mapView(new URL(request.url).searchParams));
    response.headers.set("Cache-Control", "public, max-age=30, stale-while-revalidate=300");
    return response;
  }, "The map couldn’t be loaded.");
}
