/** The Winter Rally court game's rules: lives, speed and scoring. */

export const LIVES = 3;
/** The slowest a shot ever crosses the court, and the fastest. A return is two crossings. */
export const SHOT_MS = { start: 1150, fastest: 520 } as const;
/** Every this many returns, a golden ball. */
export const GOLD_EVERY = 8;
export const POINTS = { hit: 1, perfect: 1, gold: 5 } as const;

/** A shot's time after this many returns: quicker every hit, never below the fastest. */
export const shotTime = (hits: number) => Math.max(SHOT_MS.fastest, SHOT_MS.start - hits * 22);

export interface RunStats { hits: number; perfects: number; golds: number }
export const scoreOf = ({ hits, perfects, golds }: RunStats) => hits * POINTS.hit + perfects * POINTS.perfect + golds * POINTS.gold;

