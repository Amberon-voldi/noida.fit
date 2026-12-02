import type { CSSProperties } from "react";
import { Shield, Skull } from "lucide-react";
import { DoomTeamButton } from "./DoomTeamButton";

import "./doomverse.css";

// Deterministic positions, so server and client render the same layer.
const ASH = Array.from({ length: 26 }, (_, index) => ({
  left: (index * 41 + 7) % 100,
  size: 1.5 + (index * 7) % 3,
  duration: 14 + (index * 5) % 10,
  delay: -((index * 11) % 23),
  sway: ((index % 5) - 2) * 26,
}));
const EMBERS = Array.from({ length: 7 }, (_, index) => ({
  left: (index * 29 + 13) % 100,
  duration: 12 + (index * 3) % 7,
  delay: -((index * 7) % 15),
  drift: ((index % 3) - 1) * 30,
}));

/** Drifting smoke, falling ash and a few dim embers behind a Doomverse event page. Decorative; off with reduced motion. */
export function DoomAtmosphere() {
  return (
    <div className="doom-atmosphere" aria-hidden="true">
      <span className="doom-ruins" />
      <span className="doom-smoke doom-smoke-1" /><span className="doom-smoke doom-smoke-2" /><span className="doom-smoke doom-smoke-3" />
      {ASH.map((ash, index) => (
        <span key={`a${index}`} className="doom-ash" style={{ left: `${ash.left}%`, width: ash.size, height: ash.size, animationDuration: `${ash.duration}s`, animationDelay: `${ash.delay}s`, "--sway": `${ash.sway}px` } as CSSProperties} />
      ))}
      {EMBERS.map((ember, index) => (
        <span key={`e${index}`} className="doom-ember" style={{ left: `${ember.left}%`, animationDuration: `${ember.duration}s`, animationDelay: `${ember.delay}s`, "--drift": `${ember.drift}px` } as CSSProperties} />
      ))}
    </div>
  );
}

/** The two sides of a Doomverse event as comic panels: Avengers against Doom, one shared leaderboard. */
/** `teams` holds each side's ticket type to book; without one, that side shows no Join button. */
export function DoomVersus({ capacity, teams = {} }: { capacity?: number; teams?: { avengers?: string; doom?: string } }) {
  const perTeam = typeof capacity === "number" && capacity >= 2 ? Math.floor(capacity / 2) : undefined;
  return (
    <section className="doom-versus" aria-labelledby="doom-versus-heading">
      <h2 id="doom-versus-heading" className="sr-only">The teams: Avengers versus Doom</h2>
      <span className="doom-sfx" aria-hidden="true">KRAKOOM!</span>
      <div className="doom-side doom-side-avengers">
        <Shield className="doom-side-icon" aria-hidden="true" />
        <span className="doom-side-tag">Avengers, assemble</span>
        <span className="doom-side-name">Avengers</span>
        <span className="doom-side-quote">“Whatever it takes.”</span>
        {perTeam && <span className="doom-side-count">{perTeam} heroes</span>}
        {teams.avengers && <DoomTeamButton tierId={teams.avengers} team="Avengers" />}
      </div>
      <div className="doom-vs" aria-hidden="true"><span>VS</span></div>
      <div className="doom-side doom-side-doom">
        <Skull className="doom-side-icon" aria-hidden="true" />
        <span className="doom-side-tag">Doom does not kneel</span>
        <span className="doom-side-name">Doom</span>
        <span className="doom-side-quote">“Long live Latveria.”</span>
        {perTeam && <span className="doom-side-count">{perTeam} villains</span>}
        {teams.doom && <DoomTeamButton tierId={teams.doom} team="Doom" />}
      </div>
      <p className="doom-versus-line"><b>One war. One leaderboard.</b> Pick your side when you book. Every run, rep and dare scores for it, and only one side walks out of the Doomverse standing.</p>
    </section>
  );
}
