/**
 * The Winter Rally court game: how a run scores, how fast a real one can go, and when the board freezes. Safe for
 * client and server; the server scores every run itself from these rules.
 */

/** The board stops taking runs when the tournament ends. Refunds are paid by hand from the board at this moment. */
export const LEADERBOARD_FREEZES_AT = "2027-01-10T23:59:59+05:30";
/** Share of what each of the top three paid that comes back to them. */
export const REFUND_SHARES = [100, 75, 50] as const;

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

/** The least time `hits` returns can take: each comes back across the court and goes out again. */
export function fastestRun(hits: number): number {
  let total = 0;
  for (let index = 0; index < hits; index++) total += 2 * shotTime(index);
  return total;
}

/** Why the server won't take these stats, or null. Generous on time: phones drop frames and pause in the background. */
export function runProblem(stats: RunStats, elapsedMs: number): string | null {
  const { hits, perfects, golds } = stats;
  if (![hits, perfects, golds].every(value => Number.isInteger(value) && value >= 0)) return "That run doesn’t add up";
  if (perfects > hits) return "That run doesn’t add up";
  if (golds > Math.floor(hits / GOLD_EVERY) + 1) return "That run doesn’t add up";
  if (elapsedMs < fastestRun(hits) * .9) return "That run was quicker than the ball can fly";
  return null;
}

export const leaderboardOpen = (now = Date.now()) => now < Date.parse(LEADERBOARD_FREEZES_AT);

/** "Asha K." from "Asha Kumari": the board is public. */
export function boardName(name: string): string {
  const [first = "Player", ...rest] = name.trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${last[0].toUpperCase()}.` : first;
}

export interface BoardRow { rank: number; name: string; score: number; me?: true }
export interface Leaderboard { top: BoardRow[]; me: BoardRow | null; open: boolean; /** The member can play for a place: they have a paid registration. */ eligible: boolean }
