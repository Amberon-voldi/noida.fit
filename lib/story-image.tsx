import "server-only";

import { ImageResponse } from "next/og";
import { readPublicMedia } from "@/lib/admin/media";
import { CATEGORY_LABELS } from "@/lib/config";
import { isMediaPath, sniffImageType } from "@/lib/media";
import { STORY_SIZE, clipStoryText, storyLinkLabel, storySpotLabel, storyTitle, storyWhen } from "@/lib/story-card";
import type { Event } from "@/types/event";

const LIME = "#b5f043";
const INK = "#0b0f14";
const BANNER = { width: STORY_SIZE.width, height: 1100 } as const;
/** Satori can't decode much beyond this comfortably; bigger originals fall back to the gradient. */
const RAW_IMAGE_MAX_BYTES = 3 * 1024 * 1024;

type Sharp = typeof import("sharp").default;
async function loadSharp(): Promise<Sharp | null> {
  try { return (await import("sharp")).default; } catch { return null; }
}

async function sameSiteBytes(path: string, origin: string): Promise<ArrayBuffer | null> {
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(4000) });
  return response.ok ? response.arrayBuffer() : null;
}

/**
 * The event's banner, cover-cropped to the top of the card, as a data URL. Only uploaded (/media/<id>) or
 * same-site images; with sharp it is re-encoded as the share-size JPEG, without it a JPEG or PNG original is
 * used as is. Null (the card draws a gradient instead) when there is no usable image.
 */
async function bannerImage(image: string | undefined, origin: string): Promise<string | null> {
  if (!image) return null;
  try {
    let bytes: ArrayBuffer | null = null;
    if (isMediaPath(image)) bytes = (await readPublicMedia(image.slice("/media/".length)))?.bytes ?? null;
    else if (image.startsWith("/") && !image.startsWith("//")) bytes = await sameSiteBytes(image, origin);
    if (!bytes) return null;
    const sharp = await loadSharp();
    if (sharp) {
      const jpeg = await sharp(Buffer.from(bytes), { limitInputPixels: 40_000_000 }).rotate().flatten({ background: INK })
        .resize(BANNER.width, BANNER.height, { fit: "cover", position: "attention" }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
      return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    }
    const type = sniffImageType(new Uint8Array(bytes.slice(0, 16)));
    if ((type !== "image/jpeg" && type !== "image/png") || bytes.byteLength > RAW_IMAGE_MAX_BYTES) return null;
    return `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
  } catch {
    return null;
  }
}

let logo: Promise<string | null> | null = null;
/** The noida.fit badge from /images/email-logo.png (600×192), read once; null draws a text wordmark. */
function logoImage(origin: string): Promise<string | null> {
  logo ??= sameSiteBytes("/images/email-logo.png", origin)
    .then(bytes => bytes && sniffImageType(new Uint8Array(bytes.slice(0, 16))) === "image/png" ? `data:image/png;base64,${Buffer.from(bytes).toString("base64")}` : null)
    .catch(() => null)
    .then(found => { if (!found) logo = null; return found; });
  return logo;
}

/** Geist ships in Regular only: a hairline stroke in the text colour gives the headline its weight. */
const heavy = (color: string, width: number) => ({ color, WebkitTextStroke: `${width}px ${color}` });

function Logo({ src, height }: { src: string | null; height: number }) {
  // eslint-disable-next-line @next/next/no-img-element -- drawn into the image by next/og, never served to a browser
  if (src) return <img src={src} width={height * 600 / 192} height={height} alt="" />;
  return <div style={{ display: "flex", alignItems: "center", height, padding: `0 ${height * 0.3}px`, borderRadius: height * 0.18, background: INK, fontSize: height * 0.5, letterSpacing: -1 }}>
    <span style={heavy("#f8fafc", 2)}>noida</span><span style={heavy(LIME, 2)}>.fit</span>
  </div>;
}

/** Lucide-style line icons, drawn as SVG (emoji would need a fetch from a CDN). */
const ICONS = {
  calendar: ["M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z", "M16 2v4M8 2v4M3 10h18"],
  pin: ["M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z", "M12 7a3 3 0 1 1 0 6a3 3 0 1 1 0-6Z"],
  ticket: ["M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z", "M13 5v2M13 17v2M13 11v2"],
};
function Icon({ name, size }: { name: keyof typeof ICONS; size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={LIME} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{ICONS[name].map(d => <path key={d} d={d} />)}</svg>;
}

function Row({ icon, children, color = "#e2e8f0", size = 40 }: { icon: keyof typeof ICONS; children: string; color?: string; size?: number }) {
  return <div style={{ display: "flex", alignItems: "center", marginTop: 22, fontSize: size, color }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 60, height: 60, marginRight: 24, borderRadius: 18, background: "rgba(181,240,67,0.12)", border: "2px solid rgba(181,240,67,0.35)", fontSize: 30 }}><Icon name={icon} size={32} /></div>
    <div style={{ display: "flex", flex: 1 }}>{children}</div>
  </div>;
}

export interface StoryPerson { name?: string; seat?: number }

/** The "I'm going" story card for an event as a 1080×1920 PNG. */
export async function renderStoryImage(event: Event, person: StoryPerson, origin: string): Promise<ArrayBuffer> {
  const [photo, badge] = await Promise.all([bannerImage(event.coverImageUrl ?? event.imageUrl, origin), logoImage(origin)]);
  const title = storyTitle(event.title);
  const spot = storySpotLabel(person.name, person.seat);
  const category = CATEGORY_LABELS[event.category] ?? "Fitness";
  const where = clipStoryText([event.venueName, event.sector].filter(Boolean).join(", "), 46);

  const card = <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", position: "relative", background: INK, color: "#f8fafc" }}>
    {/* The banner, or a bold gradient with the sport written across it. */}
    <div style={{ position: "absolute", top: 0, left: 0, width: BANNER.width, height: BANNER.height, display: "flex", overflow: "hidden" }}>
      {photo
        // eslint-disable-next-line @next/next/no-img-element -- drawn into the image by next/og, never served to a browser
        ? <img src={photo} width={BANNER.width} height={BANNER.height} alt="" style={{ width: BANNER.width, height: BANNER.height, objectFit: "cover" }} />
        : <div style={{ display: "flex", width: "100%", height: "100%", backgroundImage: `radial-gradient(circle at 85% 12%, rgba(250,204,21,0.55) 0%, rgba(250,204,21,0) 38%), linear-gradient(155deg, ${LIME} 0%, #3fbf6f 38%, #0e6b5c 68%, ${INK} 100%)` }}>
          <div style={{ position: "absolute", top: 300, left: -20, display: "flex", fontSize: 300, letterSpacing: -12, color: "rgba(11,15,20,0.12)", WebkitTextStroke: "6px rgba(11,15,20,0.12)" }}>{category.toUpperCase()}</div>
        </div>}
      <div style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", display: "flex", backgroundImage: `linear-gradient(180deg, rgba(11,15,20,0.55) 0%, rgba(11,15,20,0) 22%, rgba(11,15,20,0) 48%, rgba(11,15,20,0.82) 80%, ${INK} 100%)` }} />
    </div>

    {/* Below the phone's status bar and the story header. */}
    <div style={{ position: "absolute", top: 230, left: 80, right: 80, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <Logo src={badge} height={84} />
      <div style={{ display: "flex", padding: "14px 28px", borderRadius: 999, background: "rgba(11,15,20,0.72)", border: "2px solid rgba(255,255,255,0.22)", fontSize: 28, letterSpacing: 4, color: "#f8fafc" }}>{category.toUpperCase()}</div>
    </div>

    <div style={{ position: "absolute", left: 80, right: 80, bottom: 330, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignSelf: "flex-start", alignItems: "center", padding: "10px 26px 12px", borderRadius: 16, background: LIME, color: INK, fontSize: 132, lineHeight: 1, letterSpacing: -3, transform: "rotate(-2deg)", ...{ WebkitTextStroke: `5px ${INK}` } }}>I’M GOING</div>
      <div style={{ display: "flex", marginTop: 44, fontSize: title.size, lineHeight: 1.08, letterSpacing: -0.5, ...heavy("#ffffff", Math.max(2, Math.round(title.size / 32))) }}>{title.text}</div>
      {event.communityName && <div style={{ display: "flex", marginTop: 18, fontSize: 38, color: LIME }}>{clipStoryText(`with ${event.communityName}`, 42)}</div>}
      <div style={{ display: "flex", flexDirection: "column", marginTop: 20 }}>
        <Row icon="calendar">{storyWhen(event)}</Row>
        <Row icon="pin">{where}</Row>
      </div>
      {spot && <div style={{ display: "flex", alignSelf: "flex-start", alignItems: "center", marginTop: 40, padding: "16px 30px", borderRadius: 999, border: `3px dashed ${LIME}`, background: "rgba(181,240,67,0.1)", fontSize: 38, color: LIME, letterSpacing: 1 }}><Icon name="ticket" size={40} /><span style={{ marginLeft: 16 }}>{spot}</span></div>}
    </div>

    {/* Call to action, above the story's reply bar. */}
    <div style={{ position: "absolute", left: 80, right: 80, bottom: 120, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "30px 40px", borderRadius: 32, background: "#151b23", border: "2px solid rgba(181,240,67,0.4)" }}>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", fontSize: 30, color: "#b3bdca", letterSpacing: 2 }}>SEE YOU THERE · GET YOUR TICKET</div>
        {/* One line always: a long link in smaller type, so the panel never grows up into the spot pill. */}
        <div style={{ display: "flex", marginTop: 8, fontSize: storyLinkLabel(event.slug).length > 30 ? 30 : 40, whiteSpace: "nowrap", ...heavy(LIME, 1) }}>{storyLinkLabel(event.slug)}</div>
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 84, height: 84, borderRadius: 999, background: LIME, color: INK, fontSize: 48 }}>→</div>
    </div>
  </div>;

  return new ImageResponse(card, { ...STORY_SIZE }).arrayBuffer();
}
