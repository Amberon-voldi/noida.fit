import type { CSSProperties } from "react";
import "./doom-intro.css";

/**
 * Runs inline, straight after the overlay is parsed, so it plays before hydration. Once per session per
 * event; never with reduced motion. Any tap, key or wheel skips it. It must stay self-contained: it is
 * serialised with toString().
 */
function boot(key: string, length: number) {
  const intro = document.currentScript?.previousElementSibling as HTMLElement | null;
  try {
    if (!intro || sessionStorage.getItem(key) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    sessionStorage.setItem(key, "1");
  } catch {
    return;
  }
  intro.setAttribute("data-play", "");
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    removeEventListener("keydown", skip);
    removeEventListener("wheel", skip);
    intro.removeAttribute("data-play");
    intro.removeAttribute("data-skip");
  };
  const skip = () => {
    if (done || intro.hasAttribute("data-skip")) return;
    intro.setAttribute("data-skip", "");
    setTimeout(finish, 260);
  };
  intro.addEventListener("pointerdown", skip);
  addEventListener("keydown", skip);
  addEventListener("wheel", skip, { passive: true });
  setTimeout(finish, length);
}

const SPARKS = Array.from({ length: 16 }, (_, index) => {
  const angle = (index / 16) * Math.PI * 2 + (index % 2 ? .18 : 0);
  const reach = 140 + (index % 4) * 70;
  return { x: Math.round(Math.cos(angle) * reach), y: Math.round(Math.sin(angle) * reach), hue: index % 3 === 0 ? "#39ff88" : index % 3 === 1 ? "#ff6a1f" : "#fff3c4" };
});

/** The Doomverse entrance: a breach alert, a rift tearing open, AVENGERS vs DOOM panels slamming in, then the title. */
export function DoomIntro({ id, date, venue }: { id: string; date: string; venue: string }) {
  const length = 3500;
  const script = `(${boot.toString()})(${JSON.stringify(`doom-intro:${id}`)},${length})`;
  return <>
    <div className="doom-intro" aria-hidden="true" suppressHydrationWarning>
      <div className="di-shutter di-shutter-top" />
      <div className="di-shutter di-shutter-bottom" />
      <div className="di-stage">
        <div className="di-scan" />
        <div className="di-alert">
          <span className="di-alert-icon">⚠</span>
          <span className="di-alert-text">Multiverse breach detected</span>
          <span className="di-alert-sub">Reality integrity 13% · {venue}</span>
        </div>
        <div className="di-rift" />
        <div className="di-flash" />
        <div className="di-sparks">{SPARKS.map((spark, index) => <span key={index} style={{ "--x": `${spark.x}px`, "--y": `${spark.y}px`, "--c": spark.hue } as CSSProperties} />)}</div>
        <div className="di-panel di-panel-a"><span className="di-panel-tag">Heroes assemble</span><b>Avengers</b></div>
        <div className="di-panel di-panel-d"><b>Doom</b><span className="di-panel-tag">Villains rise</span></div>
        <div className="di-vs"><span>VS</span></div>
        <div className="di-wave" />
        <div className="di-title">
          <b data-text="DOOMVERSE">DOOMVERSE</b>
          <span className="di-title-sub">The Fit Fest</span>
          <small>{date} · {venue}</small>
        </div>
        <span className="di-skip">Tap to skip</span>
      </div>
    </div>
    <script dangerouslySetInnerHTML={{ __html: script }} />
  </>;
}
