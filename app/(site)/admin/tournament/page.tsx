import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/admin/auth";
import { HttpError } from "@/lib/http";
import { formatInr } from "@/lib/pricing";
import { CreateEvent } from "@/components/tournament/CreateEvent";
import { getCommunities } from "@/lib/data";
import { getTournamentSetup } from "@/lib/tournament/event";
import { refundsDue } from "@/lib/tournament/game";
import { LEADERBOARD_FREEZES_AT, leaderboardOpen } from "@/lib/tournament/game-rules";
import { listRegistrations } from "@/lib/tournament/service";
import { categoryById, TOURNAMENT, TOURNAMENT_ID, type Player } from "@/lib/tournament/winter-rally";

export const metadata: Metadata = { title: "Winter Rally registrations", robots: { index: false, follow: false } };
const who = (player: Player) => `${player.name}, ${player.phone}, born ${player.dob}, ${player.gender}, DUPR ${player.rating ?? "none"}`;

export default async function TournamentAdminPage() {
  await requireAdminPage("/admin/tournament");
  const rows = await listRegistrations().catch(error => { if (error instanceof HttpError) return null; throw error; });
  const setup = await getTournamentSetup();
  const clubs = setup.hasEvent ? [] : (await getCommunities()).map(({ slug, name }) => ({ slug, name }));
  const paid = rows?.filter(row => row.status === "paid") ?? [];
  const podium = rows ? await refundsDue().catch(() => []) : [];
  return <div className="p-4 sm:p-8">
    <h1 className="text-2xl font-bold text-white">{TOURNAMENT.name} registrations</h1>
    {setup.hasEvent ? <a className="button-secondary mt-4" href={`/organizer/events/${TOURNAMENT_ID}`}>Manage event, codes and check-in</a> : <CreateEvent clubs={clubs} />}
    <section className="mt-6 rounded-xl border border-border-subtle p-4">
      <h2 className="text-lg font-semibold text-white">Court game: refunds due</h2>
      <p className="mt-1 text-sm text-text-secondary">{leaderboardOpen() ? `Live until ${new Date(LEADERBOARD_FREEZES_AT).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}. Pay these by hand in PayU once it closes.` : "Final. Refund these by hand in PayU, against each player’s payment."} Check that a score looks humanly possible (runs, time reached) before refunding.</p>
      {podium.length ? <ol className="mt-3 space-y-2 text-sm text-text-secondary">{podium.map(item => <li key={item.rank}><span className="font-semibold text-white">#{item.rank} {item.name}</span>, score {item.score} ({item.runs} runs, reached {new Date(item.bestAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}). {item.email}, {item.phone}. Paid {formatInr(item.paid)}: <strong className="text-velocity">refund {item.share}% = {formatInr(item.refund)}</strong></li>)}</ol>
        : <p className="mt-3 text-sm text-text-secondary">No ranked runs yet.</p>}
    </section>
    {(!setup.fees.singles || !setup.fees.doubles) && <p className="mt-3 text-amber-300">Registration is closed until entry fees are set.</p>}
    {!rows ? <p className="mt-3 text-amber-300">The registrations table isn’t set up. Run npm run appwrite:tournament.</p> : <>
      <p className="mt-2 text-text-secondary">{paid.length} paid, {rows.length - paid.length} unpaid. {formatInr(paid.reduce((sum, row) => sum + row.amount, 0))} received.</p>
      <a className="button-secondary mt-4" href="/api/admin/tournament/export">Download CSV</a>
      <ul className="mt-6 divide-y divide-border-subtle">{rows.map(row => <li key={row.id} className="py-5 text-sm text-text-secondary">
        <p className="text-base font-semibold text-white">{row.lead.name} · {row.status !== "paid" ? `Unpaid ${formatInr(row.amount)}` : row.amount ? `Paid ${formatInr(row.amount)}` : "Free with a code"}{row.ratingCheck ? " · Check rating" : ""}</p>
        <p className="mt-1">{who(row.lead)}, {row.email}{row.lead.bbq ? `. ${row.lead.bbq === "veg" ? "Veg" : "Non-veg"} BBQ` : ""}</p>
        {row.idRead && <p className={`mt-1 ${row.idRead.dob === row.lead.dob || (!row.idRead.dob && row.idRead.year === Number(row.lead.dob.slice(0, 4))) ? "" : "text-amber-300"}`}>ID photo read as {row.idRead.dob ?? `born ${row.idRead.year}`}{row.idRead.dob ? (row.idRead.dob === row.lead.dob ? ", matches" : `, entered ${row.lead.dob}`) : ""}. Check the original.</p>}
        {row.guardian && <p className="mt-1">Guardian: {row.guardian.name}, {row.guardian.phone}</p>}
        <ul className="mt-2 list-disc pl-5">{row.entries.map(entry => { const category = categoryById(entry.category); return <li key={entry.category}><span className="text-white">{category?.group} {category?.name}</span>{entry.partner ? ` with ${who(entry.partner)}${entry.partner.bbq ? `, ${entry.partner.bbq} BBQ` : ""}` : ""}.</li>; })}</ul>
        {row.hasId ? <a className="mt-2 inline-block py-2 font-semibold text-velocity underline" href={`/api/admin/tournament/ids/${row.id}`} target="_blank" rel="noreferrer">Open ID photo</a> : <p className="mt-2">ID photo deleted</p>}
      </li>)}</ul>
      {!rows.length && <p className="mt-6 text-text-secondary">No registrations yet.</p>}
    </>}
  </div>;
}
