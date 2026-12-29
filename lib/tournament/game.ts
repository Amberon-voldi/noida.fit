import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "@/lib/zod";
import { createAppwriteDocument, getAppwriteDocument, listAppwriteDocuments, Query, updateAppwriteDocument } from "@/lib/appwrite/database";
import { HttpError } from "@/lib/http";
import { boardName, leaderboardOpen, REFUND_SHARES, runProblem, scoreOf, type BoardRow, type Leaderboard, type RunStats } from "./game-rules";
import { paidMembers, registrationTable, withRegistrationTable } from "./service";
import { TOURNAMENT_ID } from "./winter-rally";

/**
 * The court game's leaderboard. Scores live in the registrations table under their own tournament key, one row a
 * member, so registration code never sees them. Only members with a paid registration get on the board.
 * A run starts with a signed ticket and the server scores it from the returns made, checked against how fast the
 * ball can fly. A browser game can still be gamed, so the top three are refunded by hand after a look.
 */
export const GAME_KEY = `${TOURNAMENT_ID}/game`;
const RUN_TTL_MS = 30 * 60_000;

interface ScoreRow { tournament: string; userId: string; status: string; name: string; phone: string; email: string; amount: number; payload: string; createdAt: string }
interface ScoreData { best: number; bestAt: string; runs: number; lastStart: number; stats: RunStats }

const rowId = (userId: string) => `wrs_${createHash("sha256").update(userId).digest("hex").slice(0, 24)}`;
function secret(): string {
  const value = process.env.APPWRITE_CHECKIN_SECRET;
  if (!value || value.length < 32) throw new HttpError(503, "GAME_NOT_CONFIGURED", "The leaderboard isn’t set up");
  return value;
}
const sign = (body: string) => createHmac("sha256", secret()).update(`court-run:v1:${body}`).digest("base64url");

/** A ticket for one ranked run, or null when this member can't get on the board. */
export async function startRun(userId: string, now = Date.now()): Promise<{ ticket: string } | null> {
  if (!leaderboardOpen(now) || !(await paidMembers(userId)).has(userId)) return null;
  const body = Buffer.from(JSON.stringify({ u: userId, r: randomBytes(6).toString("hex"), t: now })).toString("base64url");
  return { ticket: `${body}.${sign(body)}` };
}

export const runSchema = z.object({
  ticket: z.string().max(400),
  hits: z.number().int().min(0).max(100_000),
  perfects: z.number().int().min(0).max(100_000),
  golds: z.number().int().min(0).max(100_000),
}).strict();

function readTicket(ticket: string, userId: string, now: number): number {
  const [body = "", mac = ""] = ticket.split(".");
  const expected = Buffer.from(sign(body)), given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new HttpError(400, "RUN_INVALID", "That run can’t be counted");
  const { u, t } = JSON.parse(Buffer.from(body, "base64url").toString()) as { u: string; t: number };
  if (u !== userId || typeof t !== "number" || now - t > RUN_TTL_MS || t > now) throw new HttpError(400, "RUN_INVALID", "That run can’t be counted");
  return t;
}

/** Scores a finished run. Keeps the member's best; each ticket counts once. */
export async function finishRun(user: { id: string; email: string }, input: z.infer<typeof runSchema>, now = Date.now()): Promise<{ score: number; best: number; rank: number | null }> {
  if (!leaderboardOpen(now)) throw new HttpError(409, "LEADERBOARD_FROZEN", "The leaderboard has closed");
  const startedAt = readTicket(input.ticket, user.id, now);
  const stats = { hits: input.hits, perfects: input.perfects, golds: input.golds };
  const problem = runProblem(stats, now - startedAt);
  if (problem) throw new HttpError(400, "RUN_INVALID", problem);
  const player = (await paidMembers(user.id)).get(user.id);
  if (!player) throw new HttpError(403, "NOT_REGISTERED", "Register for the tournament to get on the leaderboard");
  const score = scoreOf(stats);
  const id = rowId(user.id);
  const row = await withRegistrationTable(table => getAppwriteDocument<ScoreRow>(table, id));
  const data: ScoreData | null = row ? JSON.parse(row.payload) as ScoreData : null;
  if (data && startedAt <= data.lastStart) throw new HttpError(409, "RUN_USED", "That run was already counted");
  const better = !data || score > data.best;
  const next: ScoreData = better
    ? { best: score, bestAt: new Date(now).toISOString(), runs: (data?.runs ?? 0) + 1, lastStart: startedAt, stats }
    : { ...data!, runs: data!.runs + 1, lastStart: startedAt };
  if (!row) {
    // A run with no returns isn't on the board (the score column starts at 1), but it still uses its ticket.
    await withRegistrationTable(table => createAppwriteDocument<ScoreRow>(table, {
      tournament: GAME_KEY, userId: user.id, status: "score", name: player.name, phone: player.phone, email: user.email,
      amount: Math.max(1, next.best), payload: JSON.stringify(next), createdAt: new Date(now).toISOString(),
    }, id));
  } else await updateAppwriteDocument<Partial<ScoreRow>>(registrationTable(), id, { amount: Math.max(1, next.best), payload: JSON.stringify(next) });
  const board = await ranked();
  return { score, best: next.best, rank: board.find(item => item.userId === user.id)?.rank ?? null };
}

interface Ranked { userId: string; name: string; email: string; phone: string; score: number; bestAt: string; runs: number; rank: number }
/** Highest first; a tie goes to whoever got there first. Runs with no returns aren't ranked. */
async function ranked(): Promise<Ranked[]> {
  const rows = await withRegistrationTable(table => listAppwriteDocuments<ScoreRow>(table, [Query.equal("tournament", GAME_KEY)]));
  return rows.map(row => ({ row, data: JSON.parse(row.payload) as ScoreData }))
    .filter(({ data }) => data.best > 0)
    .sort((a, b) => b.data.best - a.data.best || a.data.bestAt.localeCompare(b.data.bestAt))
    .map(({ row, data }, index) => ({ userId: row.userId, name: row.name, email: row.email, phone: row.phone, score: data.best, bestAt: data.bestAt, runs: data.runs, rank: index + 1 }));
}

/** The public board: the top ten by first name and initial, and where this member stands. */
export async function leaderboard(userId?: string, now = Date.now()): Promise<Leaderboard> {
  const [all, eligible] = await Promise.all([ranked().catch(() => []), userId ? paidMembers(userId).then(found => found.has(userId), () => false) : false]);
  const show = (item: Ranked): BoardRow => ({ rank: item.rank, name: boardName(item.name), score: item.score, ...(item.userId === userId ? { me: true as const } : {}) });
  const mine = all.find(item => item.userId === userId);
  return { top: all.slice(0, 10).map(show), me: mine ? show(mine) : null, open: leaderboardOpen(now), eligible };
}

/** For admins: the top three, what each paid and what comes back to them. Refunds are made by hand in PayU. */
export async function refundsDue(): Promise<{ rank: number; name: string; email: string; phone: string; score: number; bestAt: string; runs: number; paid: number; share: number; refund: number }[]> {
  const [all, paid] = await Promise.all([ranked(), paidMembers()]);
  return all.slice(0, REFUND_SHARES.length).map((item, index) => {
    const amount = paid.get(item.userId)?.amount ?? 0, share = REFUND_SHARES[index];
    return { rank: item.rank, name: item.name, email: item.email, phone: item.phone, score: item.score, bestAt: item.bestAt, runs: item.runs, paid: amount, share, refund: Math.round(amount * share / 100) };
  });
}
