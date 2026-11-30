"use client";

import { useEffect, useRef, useState } from "react";

/** Fired when a ticket summary opens (useEventBooking), for an event page's flourish to play. */
export const CHECKOUT_OPEN_EVENT = "noida:checkout-open";

const BEAMS = [
  { angle: -18, top: 22, color: "var(--accent-velocity)", delay: 0 },
  { angle: 14, top: 38, color: "#ff2bd6", delay: 70 },
  { angle: -8, top: 55, color: "#22e4ff", delay: 130 },
  { angle: 22, top: 68, color: "var(--accent-velocity)", delay: 190 },
  { angle: -26, top: 80, color: "#ff2bd6", delay: 240 },
];
const DURATION_MS = 1100;

export type BurstTheme = "laser" | "sunset" | "run" | "rave";

/** The flourish an event plays: its tag ("laser-tag", "theme-sunset", "theme-run", "theme-rave"), else a guess from its title and category. */
export function burstThemeFor(event: { tags?: string[]; title?: string; category?: string }): BurstTheme | null {
  const tags = (event.tags ?? []).map(tag => tag.toLowerCase());
  if (tags.includes("laser-tag")) return "laser";
  for (const theme of ["sunset", "run", "rave"] as const) if (tags.includes(`theme-${theme}`)) return theme;
  const title = (event.title ?? "").toLowerCase();
  if (/sundown|sunset|golden hour/.test(title)) return "sunset";
  if (/rave|party|disco|dj/.test(title)) return "rave";
  if (event.category === "running" || /\brun\b|marathon|5k|10k/.test(title)) return "run";
  return null;
}

const PIECES = Array.from({ length: 18 }, (_, index) => index);

/**
 * The flourish that plays as an event's ticket summary opens: laser beams and a reticle (laser tag), a rising
 * sun and rays (sundowners), a finish-line confetti burst (runs), or pulsing equaliser bars (raves). It sits in
 * the top layer (a manual popover shown after the summary's dialog), never takes a tap, and doesn't play for
 * people who prefer reduced motion.
 */
export function LaserBurst({ theme = "laser" }: { theme?: BurstTheme }) {
  const ref = useRef<HTMLDivElement>(null);
  const tap = useRef({ x: 0, y: 0 });
  const [run, setRun] = useState({ count: 0, x: 0, y: 0 });

  useEffect(() => {
    const remember = (event: PointerEvent) => { tap.current = { x: event.clientX, y: event.clientY }; };
    const play = () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      setRun(value => ({ count: value.count + 1, ...tap.current }));
    };
    window.addEventListener("pointerdown", remember, { capture: true, passive: true });
    window.addEventListener(CHECKOUT_OPEN_EVENT, play);
    return () => {
      window.removeEventListener("pointerdown", remember, { capture: true });
      window.removeEventListener(CHECKOUT_OPEN_EVENT, play);
    };
  }, []);

  useEffect(() => {
    const element = ref.current;
    if (!run.count || !element || typeof element.showPopover !== "function") return;
    // After the summary's dialog has opened, so the beams layer above it.
    const frame = requestAnimationFrame(() => { try { element.showPopover(); } catch { /* Already shown. */ } });
    const done = window.setTimeout(() => { try { element.hidePopover(); } catch { /* Already hidden. */ } }, DURATION_MS);
    return () => { cancelAnimationFrame(frame); window.clearTimeout(done); };
  }, [run]);

  const { x, y } = run;
  return <div ref={ref} popover="manual" aria-hidden="true" className={`laser-burst burst-${theme}`} key={run.count}>
    {theme === "laser" && <>
      <div className="laser-burst-flash" />
      {BEAMS.map((beam, index) => <span key={index} className="laser-burst-beam" style={{ top: `${beam.top}%`, "--beam-angle": `${beam.angle}deg`, "--beam-color": beam.color, animationDelay: `${beam.delay}ms` } as React.CSSProperties} />)}
      {(x || y) ? <span className="laser-burst-reticle" style={{ left: x, top: y }} /> : null}
    </>}
    {theme === "sunset" && <>
      <div className="sunset-sky" />
      <div className="sunset-sun" />
      {PIECES.slice(0, 12).map(index => <span key={index} className="sunset-ray" style={{ "--ray": `${index * 30}deg`, animationDelay: `${index * 25}ms` } as React.CSSProperties} />)}
    </>}
    {theme === "run" && <>
      <div className="run-ribbon" />
      {PIECES.map(index => <span key={index} className="run-confetti" style={{ left: x || "50%", top: y || "60%", "--dx": `${Math.cos(index * 0.35) * (140 + (index % 4) * 40)}px`, "--dy": `${-120 - (index % 5) * 45}px`, "--rot": `${index * 47}deg`, "--hue": `${[78, 330, 190, 45][index % 4]}`, animationDelay: `${(index % 6) * 20}ms` } as React.CSSProperties} />)}
    </>}
    {theme === "rave" && <>
      <div className="rave-strobe" />
      <div className="rave-bars">{PIECES.slice(0, 14).map(index => <span key={index} style={{ animationDelay: `${(index * 53) % 300}ms`, "--hue": `${(index * 26 + 280) % 360}` } as React.CSSProperties} />)}</div>
    </>}
  </div>;
}
