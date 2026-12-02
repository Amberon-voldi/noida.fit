import type { CSSProperties } from "react";

// Deterministic ember positions, so server and client render the same layer.
const EMBERS = Array.from({ length: 22 }, (_, index) => ({
  left: (index * 37 + 11) % 100,
  size: 2 + (index * 7) % 4,
  duration: 9 + (index * 5) % 8,
  delay: -((index * 13) % 17),
  drift: ((index % 5) - 2) * 18,
  hue: index % 3 === 0 ? "var(--doom-green)" : index % 3 === 1 ? "var(--doom-ember)" : "var(--doom-blood)",
}));

/** Embers rising behind a Doomverse event page, and a faint scanline veil. Decorative; off with reduced motion. */
export function DoomAtmosphere() {
  return (
    <div className="doom-atmosphere" aria-hidden="true">
      {EMBERS.map((ember, index) => (
        <span key={index} className="doom-ember" style={{ left: `${ember.left}%`, width: ember.size, height: ember.size, animationDuration: `${ember.duration}s`, animationDelay: `${ember.delay}s`, "--drift": `${ember.drift}px`, color: ember.hue } as CSSProperties} />
      ))}
    </div>
  );
}

/** The two sides of a Doomverse event: Avengers against Doom, one shared leaderboard. */
export function DoomVersus({ capacity }: { capacity?: number }) {
  const perTeam = typeof capacity === "number" && capacity >= 2 ? Math.floor(capacity / 2) : undefined;
  return (
    <section className="doom-versus" aria-labelledby="doom-versus-heading">
      <h2 id="doom-versus-heading" className="sr-only">The teams</h2>
      <div className="doom-side doom-side-avengers">
        <span className="doom-side-tag">Team</span>
        <span className="doom-side-name">Avengers</span>
        {perTeam && <span className="doom-side-count">{perTeam} heroes</span>}
      </div>
      <div className="doom-vs" aria-hidden="true">VS</div>
      <div className="doom-side doom-side-doom">
        <span className="doom-side-tag">Team</span>
        <span className="doom-side-name">Doom</span>
        {perTeam && <span className="doom-side-count">{perTeam} villains</span>}
      </div>
      <p className="doom-versus-line">Every run, rep and dare scores for your side. One live leaderboard. One team walks away with the win.</p>
    </section>
  );
}
