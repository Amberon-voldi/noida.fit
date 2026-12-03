import type { CSSProperties } from "react";
import "./doom-intro.css";

/**
 * Runs inline, straight after the overlay is parsed, so it plays before hydration. Once per session per
 * event; never with reduced motion. Any tap, key or wheel skips it. It must stay self-contained: it is
 * serialised with toString().
 */
function boot(key: string, length: number, reveal: number, images: string[]) {
  const intro = document.currentScript?.previousElementSibling as HTMLElement | null;
  try {
    if (!intro || sessionStorage.getItem(key) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    sessionStorage.setItem(key, "1");
  } catch {
    return;
  }
  // Hold on the first (black) frame until the images are decoded, so the logo and figure never pop in late.
  intro.setAttribute("data-play", "");
  intro.setAttribute("data-wait", "");
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    removeEventListener("keydown", skip);
    removeEventListener("wheel", skip);
    intro.removeAttribute("data-play");
    intro.removeAttribute("data-skip");
    intro.removeAttribute("data-reveal");
  };
  const skip = () => {
    if (done || intro.hasAttribute("data-skip")) return;
    intro.setAttribute("data-skip", "");
    intro.setAttribute("data-reveal", "");
    setTimeout(finish, 260);
  };
  intro.addEventListener("pointerdown", skip);
  addEventListener("keydown", skip);
  addEventListener("wheel", skip, { passive: true });
  let started = false;
  const start = () => {
    if (started || done) return;
    started = true;
    intro.removeAttribute("data-wait");
    setTimeout(() => intro.setAttribute("data-reveal", ""), reveal);
    setTimeout(finish, length);
  };
  // Start once the page has loaded its code and the images are decoded, so the animation never competes with the
  // page booting; a slow phone waits at most 1.2s on the dark first frame. Two frames' wait lets it start on a clean frame.
  const ready = Promise.all([
    ...images.map(src => { const image = new Image(); image.src = src; return image.decode().catch(() => undefined); }),
    new Promise<void>(resolve => { if (document.readyState !== "loading") resolve(); else addEventListener("DOMContentLoaded", () => resolve(), { once: true }); }),
  ]);
  const go = () => requestAnimationFrame(() => requestAnimationFrame(start));
  ready.then(go);
  setTimeout(go, 1200);
}

const IMAGES = ["/images/doomverse/doomverse-logo.webp", "/images/doomverse/doom-cloak.webp"];

const SPARKS = Array.from({ length: 16 }, (_, index) => {
  const angle = (index / 16) * Math.PI * 2 + (index % 2 ? .18 : 0);
  const reach = 140 + (index % 4) * 70;
  return { x: Math.round(Math.cos(angle) * reach), y: Math.round(Math.sin(angle) * reach), hue: index % 3 === 0 ? "#74c193" : index % 3 === 1 ? "#c9cfd3" : "#3f9a63" };
});

/** The Doomverse entrance: a rift tearing open, AVENGERS vs DOOM panels slamming in, then the event logo. */
export function DoomIntro({ id, date, venue }: { id: string; date: string; venue: string }) {
  // The 4.2s timeline in doom-intro.css, started 1020ms in (where the rift opens). The page underneath is painted
  // while the logo holds still over it (about 1.9s in), well before the curtain parts at 2.4s.
  const length = 3180, reveal = 1900;
  const script = `(${boot.toString()})(${JSON.stringify(`doom-intro:${id}`)},${length},${reveal},${JSON.stringify(IMAGES)})`;
  return <>
    {/* The event logo lands at the title slam, so fetch it straight away. */}
    {IMAGES.map(src => <link key={src} rel="preload" as="image" href={src} fetchPriority="high" />)}
    <div className="doom-intro" aria-hidden="true" suppressHydrationWarning>
      <div className="di-shutter di-shutter-top" />
      <div className="di-shutter di-shutter-bottom" />
      <div className="di-stage">
        <span className="di-smoke di-smoke-1" /><span className="di-smoke di-smoke-2" />
        <span className="di-ruins" />
        <span className="di-figure" />
        <div className="di-rift" />
        <div className="di-flash" />
        <div className="di-sparks">{SPARKS.map((spark, index) => <span key={index} style={{ "--x": `${spark.x}px`, "--y": `${spark.y}px`, "--c": spark.hue } as CSSProperties} />)}</div>
        <div className="di-panel di-panel-a"><span className="di-panel-tag">Avengers, assemble</span><b>Avengers</b></div>
        <div className="di-panel di-panel-d"><b>Doom</b><span className="di-panel-tag">Doom does not kneel</span></div>
        <div className="di-vs"><span>VS</span></div>
        <div className="di-wave" />
        <div className="di-title">
          <span className="di-logo" role="img" aria-label="Doomverse: The Fit Fest" />
          <small>{date} · {venue} · Whatever it takes</small>
        </div>
        <span className="di-skip">Tap to skip</span>
      </div>
    </div>
    <script dangerouslySetInnerHTML={{ __html: script }} />
  </>;
}
