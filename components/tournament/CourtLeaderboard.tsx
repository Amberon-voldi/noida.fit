"use client";

import { useEffect, useState } from "react";
import { REFUND_SHARES, type Leaderboard } from "@/lib/tournament/game-rules";
import { BOARD_CHANGED } from "./RallyCourt";

const PLACES = ["1st", "2nd", "3rd"];

/** The court game's top ten. Reloads after each ranked run. */
export function CourtLeaderboard({ initial, signedIn }: { initial: Leaderboard; signedIn: boolean }) {
  const [board, setBoard] = useState(initial);
  useEffect(() => {
    const reload = () => fetch("/api/tournament/game", { cache: "no-store" }).then(response => response.ok ? response.json() : null).then(data => { if (data?.top) setBoard(data as Leaderboard); }, () => undefined);
    window.addEventListener(BOARD_CHANGED, reload);
    return () => window.removeEventListener(BOARD_CHANGED, reload);
  }, []);
  const meShown = board.me && board.top.some(row => row.me);

  return <section id="leaderboard" aria-labelledby="leaderboard-title" className="wr-board">
    <h2 id="leaderboard-title">Court leaderboard</h2>
    <p>Play the court at the top of the page. When the tournament ends (Sunday 10 January, 11:59 PM), the top three registered players get part of their entry fee back:</p>
    <ol className="wr-refunds">{REFUND_SHARES.map((share, index) => <li key={share}><strong>{PLACES[index]}</strong><span>{share}% back</span></li>)}</ol>
    {board.top.length > 0 ? <table>
      <thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Score</th></tr></thead>
      <tbody>
        {board.top.map(row => <tr key={row.rank} data-me={row.me ? "" : undefined} data-podium={row.rank <= 3 ? "" : undefined}><td>{row.rank}</td><td>{row.name}{row.me && " (you)"}</td><td>{row.score}</td></tr>)}
        {board.me && !meShown && <tr data-me=""><td>{board.me.rank}</td><td>{board.me.name} (you)</td><td>{board.me.score}</td></tr>}
      </tbody>
    </table> : <p className="wr-hint">No scores yet. Be the first.</p>}
    <p className="wr-hint">{!board.open ? "The leaderboard has closed. We’ll contact the top three about their refunds."
      : board.eligible ? "Your best run counts. Play as often as you like until the tournament ends."
      : signedIn ? "Register below to get on the leaderboard. Anyone can play for fun."
      : "Sign in and register below to get on the leaderboard. Anyone can play for fun."} Refunds go back to the original payment after we check the scores; a tie goes to whoever reached the score first.</p>
  </section>;
}
