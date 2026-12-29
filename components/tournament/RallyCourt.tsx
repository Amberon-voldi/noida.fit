"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Heart, Play, RotateCcw } from "lucide-react";
import { GOLD_EVERY, LIVES, POINTS, scoreOf, shotTime, type RunStats } from "@/lib/tournament/game-rules";

// Feet, as on a real court: x across (0 is the middle), y up, z away from the visitor.
const HALF_WIDTH = 10, LENGTH = 44, NET = 22, KITCHEN = 7, NET_HEIGHT = 3;
const NEAR = 1.5, FAR = 42, REACH = 2.7, SWEET = .9, HIT_HEIGHT = 2.6;
const COLOR = { court: "#16349c", kitchen: "#0e2476", line: "#f6f2df", ball: "#ffe21f", ballDark: "#b89a00", gold: "#ff8a1f", goldDark: "#b34d00", ink: "#0a1644", net: "#c3cbea" };
const IDLE_MS = 2500;
/** Tells the leaderboard below to reload after a ranked run. */
export const BOARD_CHANGED = "wr-board-changed";

interface Shot { x0: number; x1: number; toFar: boolean; start: number; time: number; peak: number; gold: boolean }
type Mode = "attract" | "countdown" | "play" | "over";
interface Result { score: number; stats: RunStats; ranked: boolean; best?: number; rank?: number | null; error?: string }

async function post(url: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "The run couldn’t be saved");
  return data;
}

/**
 * The court behind the title. On its own it plays a rally; "Play" starts a game: the near paddle follows the
 * visitor's finger, mouse or arrow keys, three misses end it, the ball speeds up, a hit on the sweet spot is a
 * Perfect and every eighth ball is golden. Signed-in players with a paid registration play for the leaderboard.
 * Pauses off screen; with reduced motion it is a still picture and the game is not offered.
 */
export function RallyCourt({ signedIn }: { signedIn: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scoreRef = useRef<HTMLParagraphElement>(null);
  const [mode, setMode] = useState<Mode>("attract");
  const [count, setCount] = useState(3);
  const [lives, setLives] = useState(LIVES);
  const [points, setPoints] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [still, setStill] = useState(false);
  /** The loop's side: what the canvas code reads and writes every frame. */
  const game = useRef({ mode: "attract" as Mode, ticket: null as string | null, lives: LIVES, stats: { hits: 0, perfects: 0, golds: 0 } as RunStats, begin: () => {} });

  const finish = useCallback(async (stats: RunStats) => {
    const ticket = game.current.ticket, score = scoreOf(stats);
    setResult({ score, stats, ranked: Boolean(ticket) });
    if (!ticket) return;
    try {
      const saved = await post("/api/tournament/game/finish", { ticket, ...stats });
      setResult({ score, stats, ranked: true, best: Number(saved.best), rank: saved.rank as number | null });
      window.dispatchEvent(new Event(BOARD_CHANGED));
    } catch (error) { setResult({ score, stats, ranked: true, error: (error as Error).message }); }
  }, []);

  const play = useCallback(async () => {
    setResult(null); setPoints(0); setLives(LIVES); setMode("countdown"); game.current.mode = "countdown";
    game.current.ticket = null;
    if (signedIn) game.current.ticket = await post("/api/tournament/game/start").then(data => (data.ticket as string | null) ?? null, () => null);
    for (const value of [3, 2, 1]) { setCount(value); await new Promise(resolve => setTimeout(resolve, 650)); }
    game.current.begin();
    setMode("play");
  }, [signedIn]);

  useEffect(() => {
    const canvas = canvasRef.current, score = scoreRef.current, hero = canvas?.parentElement;
    const context = canvas?.getContext("2d");
    if (!canvas || !hero || !score || !context) return;
    const g = context;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) queueMicrotask(() => setStill(true));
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
    function drawPaddle(x: number, z: number, face: string, swing: number, sweet = false) {
      const [px, py, scale] = at(x, HIT_HEIGHT, z);
      // The far one is drawn larger than life, or it would be a speck.
      const real = z > NET ? 1.9 : 1, w = scale * 1.5 * real, h = scale * 1.9 * real;
      g.save(); g.translate(px, py); g.rotate(Math.max(-.5, Math.min(.5, -x * .05)) - swing * .35);
      g.fillStyle = COLOR.ink; g.beginPath(); g.roundRect(-w * .13, h * .4, w * .26, h * .62, w * .08); g.fill();
      g.fillStyle = face; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, w * .3); g.fill();
      g.strokeStyle = COLOR.ink; g.lineWidth = Math.max(1, w * .06); g.beginPath(); g.roundRect(-w * .4, -h * .42, w * .8, h * .84, w * .22); g.stroke();
      // The sweet spot, while playing: a hit inside it is a Perfect.
      if (sweet) { g.globalAlpha = .45; g.fillStyle = COLOR.ink; g.beginPath(); g.arc(0, 0, w * .2, 0, 7); g.fill(); g.globalAlpha = 1; }
      g.restore();
    }
    function drawBall(px: number, py: number, r: number, spin: number, gold: boolean) {
      g.save(); g.translate(px, py); g.rotate(spin);
      if (gold) { g.globalAlpha = .35; g.fillStyle = COLOR.gold; g.beginPath(); g.arc(0, 0, r * 1.9, 0, 7); g.fill(); g.globalAlpha = 1; }
      g.fillStyle = gold ? COLOR.gold : COLOR.ball; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill();
      if (r > 3) {
        g.fillStyle = gold ? COLOR.goldDark : COLOR.ballDark;
        const holes = [[0, 0, .16], ...Array.from({ length: 6 }, (_, index) => [Math.cos(index * Math.PI / 3) * .58, Math.sin(index * Math.PI / 3) * .58, .13])];
        for (const [x, y, size] of holes) { g.beginPath(); g.arc(x * r, y * r, size * r, 0, 7); g.fill(); }
      }
      g.restore();
    }

    let me = 0, far = 0, target = 0, rally = 0, best = 0, lastMove = -Infinity, meHit = -Infinity, farHit = -Infinity, missedAt = 0;
    let burst: { x: number; y: number; z: number; time: number; gold: boolean } | null = null;
    const pops: { text: string; x: number; time: number; tone: string }[] = [];
    let shot: Shot = { x0: 0, x1: 3, toFar: false, start: 0, time: 1150, peak: 4.2, gold: false };
    const state = game.current;
    const live = () => state.mode === "play";
    const playing = (now: number) => live() || now - lastMove < IDLE_MS;
    const random = (reach: number) => (Math.random() * 2 - 1) * reach;
    const buzz = (ms: number) => { try { navigator.vibrate?.(ms); } catch { /* not on this phone */ } };
    function label(now: number) {
      const text = live() || state.mode === "over" || state.mode === "countdown" ? ""
        : missedAt ? `Out! Best rally ${best}` : playing(now) || rally > 0 && lastMove > 0 ? `Rally ${rally}${best > rally ? ` · Best ${best}` : ""}` : "";
      if (score!.textContent !== text) score!.textContent = text;
    }
    const place = (now: number) => {
      const t = (now - shot.start) / shot.time;
      const from = shot.toFar ? NEAR : FAR, to = shot.toFar ? FAR : NEAR;
      return { t, x: shot.x0 + (shot.x1 - shot.x0) * t, y: Math.max(.2, HIT_HEIGHT + shot.peak * 4 * t * (1 - t)), z: from + (to - from) * t };
    };
    /** The far player sends one back: wider and quicker as the game goes on. */
    function serve(now: number, from: number) {
      const hits = state.stats.hits;
      const wide = live() ? Math.min(9, 5 + hits * .2) : 8;
      const gold = live() && hits > 0 && hits % GOLD_EVERY === 0;
      shot = { x0: from, x1: random(wide), toFar: false, start: now, time: live() ? shotTime(hits) : Math.max(700, 1150 - rally * 28), peak: 3.4 + Math.random() * 1.6, gold };
      farHit = now;
    }
    state.begin = () => {
      const now = performance.now();
      state.mode = "play"; state.lives = LIVES; state.stats = { hits: 0, perfects: 0, golds: 0 };
      missedAt = 0; pops.length = 0; target = me;
      serve(now, far);
    };

    function update(now: number, step: number) {
      if (missedAt) {
        if (now - missedAt < 900) return;
        missedAt = 0; rally = 0;
        if (state.mode === "over") return;
        serve(now, far);
        return;
      }
      if (state.mode === "over" || state.mode === "countdown") { far += (0 - far) * Math.min(1, step * 6); return; }
      const ball = place(now);
      const goal = playing(now) ? target : shot.toFar ? 0 : shot.x1;
      me += (goal - me) * Math.min(1, step * (playing(now) ? 22 : 6));
      far += ((shot.toFar ? shot.x1 : 0) - far) * Math.min(1, step * 6);
      if (ball.t < 1) return;
      if (shot.toFar) { serve(now, shot.x1); return; }
      const off = Math.abs(me - shot.x1);
      if (!playing(now) || off < REACH) {
        meHit = now; burst = { x: shot.x1, y: HIT_HEIGHT, z: NEAR, time: now, gold: shot.gold };
        if (live()) {
          const perfect = off < SWEET;
          state.stats.hits += 1;
          if (perfect) state.stats.perfects += 1;
          if (shot.gold) state.stats.golds += 1;
          const gained = POINTS.hit + (perfect ? POINTS.perfect : 0) + (shot.gold ? POINTS.gold : 0);
          pops.push({ text: shot.gold ? `Golden! +${gained}` : perfect ? `Perfect! +${gained}` : `+${gained}`, x: shot.x1, time: now, tone: shot.gold ? COLOR.gold : perfect ? COLOR.ball : COLOR.line });
          setPoints(scoreOf(state.stats));
          buzz(shot.gold || perfect ? 25 : 12);
        } else if (playing(now)) { rally += 1; best = Math.max(best, rally); }
        // Where it meets the paddle aims it: off the edge sends it wide.
        const aim = playing(now) ? Math.max(-8, Math.min(8, shot.x1 + (shot.x1 - me) * 3.2)) : random(7);
        shot = { x0: shot.x1, x1: aim, toFar: true, start: now, time: live() ? shotTime(state.stats.hits) : Math.max(700, 1150 - rally * 28), peak: 3.4 + Math.random() * 1.6, gold: false };
        return;
      }
      missedAt = now;
      if (live()) {
        state.lives -= 1; setLives(state.lives); buzz(90);
        pops.push({ text: state.lives ? "Missed!" : "Game over", x: shot.x1, time: now, tone: "#ff8a65" });
        if (!state.lives) { state.mode = "over"; setMode("over"); void finish({ ...state.stats }); }
      }
    }

    function draw(now: number) {
      g.clearRect(0, 0, width, height);
      g.fillStyle = "#8fa0dc";
      for (const flake of flakes) {
        const y = reduced ? flake.y : (flake.y + now / 1000 * flake.v) % 1;
        g.beginPath(); g.arc(((flake.x + Math.sin(now / 2600 + flake.y * 9) * .012) % 1) * width, y * height, flake.r, 0, 7); g.fill();
      }
      drawCourt();
      const swing = (since: number) => Math.max(0, 1 - (now - since) / 240) ** 2;
      drawPaddle(far, FAR, COLOR.line, swing(farHit));
      const ball = place(missedAt ? now : Math.min(now, shot.start + shot.time));
      const visible = ball.z > -depth + 3 && state.mode !== "countdown";
      if (visible) {
        const [sx, sy, sr] = at(ball.x, 0, Math.max(ball.z, 0));
        g.fillStyle = "rgb(5 15 56 / .55)"; g.beginPath(); g.ellipse(sx, sy, sr * .5, sr * .16, 0, 0, 7); g.fill();
      }
      const flying = () => {
        if (!visible) return;
        for (let index = 7; index > 0 && !reduced; index--) {
          const past = place(Math.max(shot.start, now - index * 20));
          const [px, py, scale] = at(past.x, past.y, past.z);
          // Past the viewer, after a miss: nothing to draw.
          if (scale <= 0) continue;
          g.globalAlpha = .3 * (1 - index / 8); g.fillStyle = shot.gold ? COLOR.gold : COLOR.ball; g.beginPath(); g.arc(px, py, scale * .36 * (1 - index / 12), 0, 7); g.fill();
        }
        g.globalAlpha = 1;
        const [px, py, scale] = at(ball.x, ball.y, ball.z);
        if (scale <= 0) return;
        drawBall(px, py, Math.max(2.5, scale * .4), now / 130 * (shot.toFar ? 1 : -1), shot.gold);
      };
      if (ball.z > NET) { flying(); drawNet(); } else { drawNet(); flying(); }
      drawPaddle(me, NEAR, COLOR.ball, swing(meHit), live());
      const age = burst ? (now - burst.time) / 320 : 1;
      if (burst && age < 1) {
        const [px, py, scale] = at(burst.x, burst.y, burst.z);
        const reach = 1 - (1 - age) ** 3;
        g.strokeStyle = burst.gold ? COLOR.gold : COLOR.line; g.lineWidth = scale * .1 * (1 - age); g.lineCap = "round"; g.beginPath();
        for (let index = 0; index < 9; index++) {
          const a = index / 9 * Math.PI * 2;
          g.moveTo(px + Math.cos(a) * scale * (1 + reach * .7), py + Math.sin(a) * scale * (1 + reach * .7));
          g.lineTo(px + Math.cos(a) * scale * (1.3 + reach * 1.2), py + Math.sin(a) * scale * (1.3 + reach * 1.2));
        }
        g.stroke();
      }
      // Points float up from where the ball was met.
      for (let index = pops.length - 1; index >= 0; index--) {
        const pop = pops[index], t = (now - pop.time) / 900;
        if (t >= 1) { pops.splice(index, 1); continue; }
        const [px, py, scale] = at(pop.x, HIT_HEIGHT + 2.2 + t * 2, NEAR);
        g.globalAlpha = 1 - t * t; g.fillStyle = pop.tone; g.font = `italic 900 ${Math.max(16, scale * 1.1)}px system-ui, sans-serif`; g.textAlign = "center";
        g.fillText(pop.text, px, py); g.globalAlpha = 1;
      }
    }

    size();
    if (reduced) {
      shot = { x0: 4, x1: -3, toFar: true, start: 0, time: 1000, peak: 5, gold: false }; me = 4; far = -3;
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
    const toCourt = (clientX: number) => {
      const box = hero.getBoundingClientRect();
      return Math.max(-HALF_WIDTH, Math.min(HALF_WIDTH, (clientX - box.left - middle) / (focal / (NEAR + depth))));
    };
    const move = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest("a, button")) return;
      target = toCourt(event.clientX);
      // Joining in mid-rally starts the visitor's own count.
      if (!playing(performance.now())) rally = 0;
      lastMove = performance.now();
    };
    const keys = (event: KeyboardEvent) => {
      if (!live() || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      target = Math.max(-HALF_WIDTH, Math.min(HALF_WIDTH, target + (event.key === "ArrowLeft" ? -1.6 : 1.6)));
    };
    const resized = new ResizeObserver(size); resized.observe(hero);
    const seen = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; run(); }); seen.observe(hero);
    hero.addEventListener("pointermove", move); hero.addEventListener("pointerdown", move);
    window.addEventListener("keydown", keys);
    document.addEventListener("visibilitychange", run);
    return () => {
      cancelAnimationFrame(frame); resized.disconnect(); seen.disconnect();
      hero.removeEventListener("pointermove", move); hero.removeEventListener("pointerdown", move);
      window.removeEventListener("keydown", keys);
      document.removeEventListener("visibilitychange", run);
    };
  }, [finish]);

  // While a game runs, a finger on the court steers instead of scrolling.
  useEffect(() => {
    const hero = canvasRef.current?.parentElement;
    if (!hero) return;
    hero.toggleAttribute("data-playing", mode === "countdown" || mode === "play");
  }, [mode]);

  return <>
    <canvas ref={canvasRef} className="wr-court" aria-hidden="true" />
    <p ref={scoreRef} className="wr-score" aria-hidden="true" />
    {!still && <div className="wr-game" data-mode={mode}>
      {mode === "attract" && <button type="button" className="wr-play" onClick={play}><Play size={18} fill="currentColor" aria-hidden="true" /> Play for a refund</button>}
      {mode === "countdown" && <p className="wr-count" aria-live="assertive">{count}</p>}
      {mode === "play" && <p className="wr-hud" aria-live="off"><span aria-label={`${lives} lives left`}>{Array.from({ length: LIVES }, (_, index) => <Heart key={index} size={18} fill={index < lives ? "currentColor" : "none"} aria-hidden="true" />)}</span><strong>{points}</strong></p>}
      {mode === "over" && result && <div className="wr-over" role="status">
        <p className="wr-over-score"><span>Score</span><strong>{result.score}</strong></p>
        <p>{result.stats.hits} returns, {result.stats.perfects} perfect, {result.stats.golds} golden.</p>
        {result.ranked ? result.error ? <p>{result.error}</p> : result.best === undefined ? <p>Saving…</p>
          : <p>{result.rank ? `You’re #${result.rank} on the leaderboard` : "On the leaderboard"}{result.best > result.score ? ` with your best, ${result.best}` : result.score > 0 ? ", with a new best" : ""}.</p>
          : <p>{signedIn ? "Register for the tournament to play for the leaderboard." : "Sign in and register to play for the leaderboard."} <a href="#leaderboard">How it works</a></p>}
        <button type="button" className="wr-play" onClick={play}><RotateCcw size={18} aria-hidden="true" /> Play again</button>
      </div>}
    </div>}
  </>;
}
