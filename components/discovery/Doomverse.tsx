import type { CSSProperties } from "react";
import { Shield, Skull } from "lucide-react";
import { DoomTeamButton } from "./DoomTeamButton";

// Deterministic ember positions, so server and client render the same layer.
const EMBERS = Array.from({ length: 22 }, (_, index) => ({
  left: (index * 37 + 11) % 100,
  size: 2 + (index * 7) % 4,
  duration: 9 + (index * 5) % 8,
  delay: -((index * 13) % 17),
  drift: ((index % 5) - 2) * 18,
  hue: index % 3 === 0 ? "var(--doom-green)" : index % 3 === 1 ? "var(--doom-ember)" : "var(--doom-blood)",
}));

// Meteors streaking down the doomsday sky.
const METEORS = [
  { top: -8, left: 72, delay: 0, duration: 7 },
  { top: 6, left: 98, delay: -3.2, duration: 9 },
  { top: -14, left: 46, delay: -5.6, duration: 11 },
  { top: 18, left: 110, delay: -1.4, duration: 8.5 },
];

/** Embers rising and meteors falling behind a Doomverse event page. Decorative; off with reduced motion. */
export function DoomAtmosphere() {
  return (
    <div className="doom-atmosphere" aria-hidden="true">
      {METEORS.map((meteor, index) => <span key={`m${index}`} className="doom-meteor" style={{ top: `${meteor.top}%`, left: `${meteor.left}%`, animationDelay: `${meteor.delay}s`, animationDuration: `${meteor.duration}s` }} />)}
      {EMBERS.map((ember, index) => (
        <span key={index} className="doom-ember" style={{ left: `${ember.left}%`, width: ember.size, height: ember.size, animationDuration: `${ember.duration}s`, animationDelay: `${ember.delay}s`, "--drift": `${ember.drift}px`, color: ember.hue } as CSSProperties} />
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
        <span className="doom-side-tag">Heroes assemble</span>
        <span className="doom-side-name">Avengers</span>
        {perTeam && <span className="doom-side-count">{perTeam} heroes</span>}
        {teams.avengers && <DoomTeamButton tierId={teams.avengers} team="Avengers" />}
      </div>
      <div className="doom-vs" aria-hidden="true"><span>VS</span></div>
      <div className="doom-side doom-side-doom">
        <Skull className="doom-side-icon" aria-hidden="true" />
        <span className="doom-side-tag">Villains rise</span>
        <span className="doom-side-name">Doom</span>
        {perTeam && <span className="doom-side-count">{perTeam} villains</span>}
        {teams.doom && <DoomTeamButton tierId={teams.doom} team="Doom" />}
      </div>
      <p className="doom-versus-line"><b>One war. One leaderboard.</b> Pick your side when you book. Every run, rep and dare scores for it, and only one team walks out of the Doomverse victorious.</p>
    </section>
  );
}
