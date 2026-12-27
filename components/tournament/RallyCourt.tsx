"use client";

import { useEffect, useRef } from "react";

// Feet, as on a real court: x across (0 is the middle), y up, z away from the visitor.
const HALF_WIDTH = 10, LENGTH = 44, NET = 22, KITCHEN = 7, NET_HEIGHT = 3;
const NEAR = 1.5, FAR = 42, REACH = 2.7, HIT_HEIGHT = 2.6;
const COLOR = { court: "#16349c", kitchen: "#0e2476", line: "#f6f2df", ball: "#ffe21f", ballDark: "#b89a00", ink: "#0a1644", net: "#c3cbea" };
const IDLE_MS = 2500;

interface Shot { x0: number; x1: number; toFar: boolean; start: number; time: number; peak: number }

/**
 * A live rally behind the title. The near paddle follows the visitor's pointer or finger, and plays by itself
 * until they join in; a miss starts the count again. Pauses off screen, and is a still picture with reduced motion.
 */
export function RallyCourt() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scoreRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current, score = scoreRef.current, hero = canvas?.parentElement;
    const context = canvas?.getContext("2d");
    if (!canvas || !hero || !score || !context) return;
    const g = context;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = 0, height = 0, middle = 0, horizon = 0, focal = 0, eye = 0;
    const depth = 13;
    const flakes = Array.from({ length: 46 }, (_, index) => ({ x: (index * .7549) % 1, y: (index * .5698) % 1, r: 1 + (index % 3) * .7, v: .018 + (index % 5) * .006 }));

    function size() {
      const box = hero!.getBoundingClientRect();
      const ratio = Math.min(devicePixelRatio || 1, 2);
      width = box.width; height = box.height;
      canvas!.width = Math.round(width * ratio); canvas!.height = Math.round(height * ratio);
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      const wide = width >= 1100;
      middle = wide ? width * .69 : width * .5;
      const nearHalf = wide ? Math.min(width * .29, 520) : Math.min(width * .45, 200);
      focal = nearHalf * depth / HALF_WIDTH;
      eye = wide ? 11 : 15;
      // The near baseline sits just above the hero's bottom edge.
      horizon = height - (wide ? 54 : 74) - focal * eye / depth;
    }
    const at = (x: number, y: number, z: number): [number, number, number] => {
      const scale = focal / (z + depth);
      return [middle + x * scale, horizon + (eye - y) * scale, scale];
    };
    function shape(points: [number, number, number][], fill: string) {
      g.beginPath();
      points.forEach(([x, y, z], index) => { const [px, py] = at(x, y, z); if (index) g.lineTo(px, py); else g.moveTo(px, py); });
      g.closePath(); g.fillStyle = fill; g.fill();
    }
    const band = (z0: number, z1: number, fill: string, half = HALF_WIDTH) => shape([[-half, 0, z0], [half, 0, z0], [half, 0, z1], [-half, 0, z1]], fill);
    /** A painted line two inches wide, a little more so it holds up in the distance. */
    const across = (z: number) => band(z - .16, z + .16, COLOR.line);
    const along = (x: number, z0: number, z1: number) => shape([[x - .11, 0, z0], [x + .11, 0, z0], [x + .11, 0, z1], [x - .11, 0, z1]], COLOR.line);

    function drawCourt() {
      band(0, LENGTH, COLOR.court);
      band(NET - KITCHEN, NET + KITCHEN, COLOR.kitchen);
      [0, NET - KITCHEN, NET + KITCHEN, LENGTH].forEach(across);
      along(-HALF_WIDTH, -.16, LENGTH); along(HALF_WIDTH, -.16, LENGTH);
      along(0, 0, NET - KITCHEN); along(0, NET + KITCHEN, LENGTH);
    }
    function drawNet() {
      const half = HALF_WIDTH + 1;
      g.strokeStyle = COLOR.net; g.lineWidth = 1; g.globalAlpha = .38; g.beginPath();
      for (let x = -half; x <= half + .01; x += .55) { const a = at(x, 0, NET), b = at(x, NET_HEIGHT, NET); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }
      for (let y = .5; y < NET_HEIGHT; y += .5) { const a = at(-half, y, NET), b = at(half, y, NET); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); }
      g.stroke(); g.globalAlpha = 1;
      shape([[-half, NET_HEIGHT - .2, NET], [half, NET_HEIGHT - .2, NET], [half, NET_HEIGHT + .1, NET], [-half, NET_HEIGHT + .1, NET]], COLOR.line);
      for (const x of [-half, half]) shape([[x - .14, 0, NET], [x + .14, 0, NET], [x + .14, NET_HEIGHT + .3, NET], [x - .14, NET_HEIGHT + .3, NET]], COLOR.line);
    }
    /** `swing` runs 1 to 0 after a hit. */
    function drawPaddle(x: number, z: number, face: string, swing: number) {
      const [px, py, scale] = at(x, HIT_HEIGHT, z);
      // The far one is drawn larger than life, or it would be a speck.
      const real = z > NET ? 1.9 : 1, w = scale * 1.5 * real, h = scale * 1.9 * real;
      g.save(); g.translate(px, py); g.rotate(Math.max(-.5, Math.min(.5, -x * .05)) - swing * .35);
      g.fillStyle = COLOR.ink; g.beginPath(); g.roundRect(-w * .13, h * .4, w * .26, h * .62, w * .08); g.fill();
      g.fillStyle = face; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, w * .3); g.fill();
      g.strokeStyle = COLOR.ink; g.lineWidth = Math.max(1, w * .06); g.beginPath(); g.roundRect(-w * .4, -h * .42, w * .8, h * .84, w * .22); g.stroke();
      g.restore();
    }
    function drawBall(px: number, py: number, r: number, spin: number) {
      g.save(); g.translate(px, py); g.rotate(spin);
      g.fillStyle = COLOR.ball; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill();
      if (r > 3) {
        g.fillStyle = COLOR.ballDark;
        const holes = [[0, 0, .16], ...Array.from({ length: 6 }, (_, index) => [Math.cos(index * Math.PI / 3) * .58, Math.sin(index * Math.PI / 3) * .58, .13])];
        for (const [x, y, size] of holes) { g.beginPath(); g.arc(x * r, y * r, size * r, 0, 7); g.fill(); }
      }
      g.restore();
    }

    let me = 0, far = 0, target = 0, count = 0, best = 0, lastMove = -Infinity, meHit = -Infinity, farHit = -Infinity, missedAt = 0;
    let burst: { x: number; y: number; z: number; time: number } | null = null;
    let shot: Shot = { x0: 0, x1: 3, toFar: false, start: 0, time: 1150, peak: 4.2 };
    const playing = (now: number) => now - lastMove < IDLE_MS;
    const pace = () => Math.max(700, 1150 - count * 28);
    const random = (reach: number) => (Math.random() * 2 - 1) * reach;
    function label(now: number) {
      const text = missedAt ? `Out! Best rally ${best}` : playing(now) || count > 0 && lastMove > 0 ? `Rally ${count}${best > count ? ` · Best ${best}` : ""}` : "Your court. Move to play.";
      if (score!.textContent !== text) score!.textContent = text;
    }
    const place = (now: number) => {
      const t = (now - shot.start) / shot.time;
      const from = shot.toFar ? NEAR : FAR, to = shot.toFar ? FAR : NEAR;
      return { t, x: shot.x0 + (shot.x1 - shot.x0) * t, y: Math.max(.2, HIT_HEIGHT + shot.peak * 4 * t * (1 - t)), z: from + (to - from) * t };
    };

    function update(now: number, step: number) {
      if (missedAt) {
        if (now - missedAt > 900) { missedAt = 0; count = 0; shot = { x0: far, x1: random(5), toFar: false, start: now, time: 1150, peak: 4.2 }; farHit = now; }
        return;
      }
      const ball = place(now);
      const goal = playing(now) ? target : shot.toFar ? 0 : shot.x1;
      me += (goal - me) * Math.min(1, step * (playing(now) ? 22 : 6));
      far += ((shot.toFar ? shot.x1 : 0) - far) * Math.min(1, step * 6);
      if (ball.t < 1) return;
      if (shot.toFar) {
        farHit = now;
        shot = { x0: shot.x1, x1: random(8), toFar: false, start: now, time: pace(), peak: 3.4 + Math.random() * 1.6 };
      } else if (!playing(now) || Math.abs(me - shot.x1) < REACH) {
        meHit = now; burst = { x: shot.x1, y: HIT_HEIGHT, z: NEAR, time: now };
        if (playing(now)) { count += 1; best = Math.max(best, count); }
        const aim = playing(now) ? Math.max(-8, Math.min(8, shot.x1 + (shot.x1 - me) * 3.2)) : random(7);
        shot = { x0: shot.x1, x1: aim, toFar: true, start: now, time: pace(), peak: 3.4 + Math.random() * 1.6 };
      } else missedAt = now;
    }

    function draw(now: number) {
      g.clearRect(0, 0, width, height);
      g.fillStyle = "#8fa0dc";
      for (const flake of flakes) {
        const y = still ? flake.y : (flake.y + now / 1000 * flake.v) % 1;
        g.beginPath(); g.arc(((flake.x + Math.sin(now / 2600 + flake.y * 9) * .012) % 1) * width, y * height, flake.r, 0, 7); g.fill();
      }
      drawCourt();
      const swing = (since: number) => Math.max(0, 1 - (now - since) / 240) ** 2;
      drawPaddle(far, FAR, COLOR.line, swing(farHit));
      const ball = place(missedAt ? now : Math.min(now, shot.start + shot.time));
      const visible = ball.z > -depth + 3;
      if (visible) {
        const [sx, sy, sr] = at(ball.x, 0, Math.max(ball.z, 0));
        g.fillStyle = "rgb(5 15 56 / .55)"; g.beginPath(); g.ellipse(sx, sy, sr * .5, sr * .16, 0, 0, 7); g.fill();
      }
      const flying = () => {
        if (!visible) return;
        for (let index = 7; index > 0 && !still; index--) {
          const past = place(Math.max(shot.start, now - index * 20));
          const [px, py, scale] = at(past.x, past.y, past.z);
          g.globalAlpha = .3 * (1 - index / 8); g.fillStyle = COLOR.ball; g.beginPath(); g.arc(px, py, scale * .36 * (1 - index / 12), 0, 7); g.fill();
        }
        g.globalAlpha = 1;
        const [px, py, scale] = at(ball.x, ball.y, ball.z);
        drawBall(px, py, Math.max(2.5, scale * .4), now / 130 * (shot.toFar ? 1 : -1));
      };
      if (ball.z > NET) { flying(); drawNet(); } else { drawNet(); flying(); }
      drawPaddle(me, NEAR, COLOR.ball, swing(meHit));
      const age = burst ? (now - burst.time) / 320 : 1;
      if (burst && age < 1) {
        const [px, py, scale] = at(burst.x, burst.y, burst.z);
        const reach = 1 - (1 - age) ** 3;
        g.strokeStyle = COLOR.line; g.lineWidth = scale * .1 * (1 - age); g.lineCap = "round"; g.beginPath();
        for (let index = 0; index < 9; index++) {
          const a = index / 9 * Math.PI * 2;
          g.moveTo(px + Math.cos(a) * scale * (1 + reach * .7), py + Math.sin(a) * scale * (1 + reach * .7));
          g.lineTo(px + Math.cos(a) * scale * (1.3 + reach * 1.2), py + Math.sin(a) * scale * (1.3 + reach * 1.2));
        }
        g.stroke();
      }
    }

    size();
    if (still) {
      shot = { x0: 4, x1: -3, toFar: true, start: 0, time: 1000, peak: 5 }; me = 4; far = -3;
      const redraw = () => { size(); draw(420); };
      redraw(); score.textContent = "";
      const resized = new ResizeObserver(redraw); resized.observe(hero);
      return () => resized.disconnect();
    }

    let frame = 0, last = performance.now(), onScreen = true;
    shot.start = last;
    function tick(now: number) {
      // Coming back to the page carries on from where the ball was.
      const gap = now - last;
      if (gap > 200) { shot.start += gap; if (missedAt) missedAt += gap; }
      const step = Math.min(gap, 50) / 1000; last = now;
      update(now, step); draw(now); label(now);
      frame = requestAnimationFrame(tick);
    }
    const run = () => { cancelAnimationFrame(frame); if (onScreen && !document.hidden) frame = requestAnimationFrame(tick); };
    const move = (event: PointerEvent) => {
      const box = hero.getBoundingClientRect();
      target = Math.max(-HALF_WIDTH, Math.min(HALF_WIDTH, (event.clientX - box.left - middle) / (focal / (NEAR + depth))));
      // Joining in mid-rally starts the visitor's own count.
      if (!playing(performance.now())) count = 0;
      lastMove = performance.now();
    };
    const resized = new ResizeObserver(size); resized.observe(hero);
    const seen = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; run(); }); seen.observe(hero);
    hero.addEventListener("pointermove", move); hero.addEventListener("pointerdown", move);
    document.addEventListener("visibilitychange", run);
    return () => {
      cancelAnimationFrame(frame); resized.disconnect(); seen.disconnect();
      hero.removeEventListener("pointermove", move); hero.removeEventListener("pointerdown", move);
      document.removeEventListener("visibilitychange", run);
    };
  }, []);

  return <><canvas ref={canvasRef} className="wr-court" aria-hidden="true" /><p ref={scoreRef} className="wr-score" aria-hidden="true" /></>;
}
