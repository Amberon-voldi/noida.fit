import Link from "next/link";
import { Trophy, UsersRound } from "lucide-react";
import type { ClubEntry, MemberEntry } from "@/lib/leaderboard";
import "./gamification.css";

const checkIns = (count: number) => `${count} check-in${count === 1 ? "" : "s"}`;

function Rank({ rank }: { rank: number }) {
  return <span className={`board-rank${rank <= 3 ? ` is-top is-${rank}` : ""}`}><span className="sr-only">Rank </span>{rank}</span>;
}

/** Opted-in members, shown as first name + last initial only. */
export function MemberBoard({ members, empty }: { members: MemberEntry[]; empty: string }) {
  if (!members.length) return <div className="board-empty"><UsersRound size={20} aria-hidden="true" /><p>{empty}</p></div>;
  return <ol className="board-list">{members.map(member => <li key={`${member.rank}-${member.name}`} className="board-row">
    <Rank rank={member.rank} />
    <span className="board-name">{member.name}</span>
    <span className="board-count">{checkIns(member.count)}</span>
  </li>)}</ol>;
}

export function ClubBoard({ clubs }: { clubs: ClubEntry[] }) {
  if (!clubs.length) return <div className="board-empty"><Trophy size={20} aria-hidden="true" /><p>No verified club check-ins yet this month. The first session checked in puts its club on the board.</p></div>;
  return <ol className="board-list">{clubs.map(club => <li key={club.slug} className="board-row">
    <Rank rank={club.rank} />
    <Link href={`/community/${club.slug}`} className="board-name board-link">{club.name}</Link>
    <span className="board-count">{checkIns(club.count)}</span>
  </li>)}</ol>;
}
