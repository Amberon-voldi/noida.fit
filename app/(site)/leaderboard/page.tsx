import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Trophy, UsersRound } from "lucide-react";
import { getMonthlyLeaderboard } from "@/lib/leaderboard";
import { ClubBoard, MemberBoard } from "@/components/gamification/Leaderboards";

export const metadata: Metadata = {
  title: "Leaderboard — NOIDA.FIT",
  description: "This month’s most active members and clubs in Noida, from organizer-verified check-ins.",
  alternates: { canonical: "/leaderboard" },
};

export default async function LeaderboardPage() {
  // A read that fails shows empty boards rather than an error page.
  const board = await getMonthlyLeaderboard(10).catch(error => {
    console.error("[leaderboard] could not be read", { message: error instanceof Error ? error.message : String(error) });
    return { month: new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date()), members: [], clubs: [] };
  });
  return (
    <div className="min-h-full">
      <header className="public-page-header border-b border-border-subtle px-4 py-4 sm:px-6 sm:py-5 lg:px-8">
        <div className="mx-auto max-w-5xl">
          <p className="eyebrow">{board.month}</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Leaderboard</h1>
          <p className="mt-1 text-sm text-text-secondary">Counted from organizer-verified check-ins this month, India time.</p>
        </div>
      </header>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        <div className="leaderboard-grid">
          <section className="gamify-card" aria-labelledby="board-members">
            <div className="gamify-head"><h2 id="board-members" className="flex items-center gap-2 text-lg font-bold"><UsersRound className="size-5 text-velocity" aria-hidden="true" />Top members</h2><span className="gamify-count">{board.month}</span></div>
            <MemberBoard members={board.members} empty="No one on the board yet this month. Members appear here once they choose to, after a verified check-in." />
            <p className="leaderboard-note">Only members who switched on “Show me on leaderboards” are listed, as first name and last initial. <Link href="/account#settings" className="font-semibold text-velocity hover:text-velocity-glow">Choose in your settings</Link>.</p>
          </section>
          <section className="gamify-card" aria-labelledby="board-clubs">
            <div className="gamify-head"><h2 id="board-clubs" className="flex items-center gap-2 text-lg font-bold"><Trophy className="size-5 text-velocity" aria-hidden="true" />Top clubs</h2><span className="gamify-count">{board.month}</span></div>
            <ClubBoard clubs={board.clubs} />
            <p className="leaderboard-note">Every verified check-in at a club’s published sessions counts. Ties go to the club that got there first.</p>
          </section>
        </div>
        <Link href="/events" className="button-secondary mt-8">Find a session to climb the board<ArrowUpRight size={16} aria-hidden="true" /></Link>
      </div>
    </div>
  );
}
