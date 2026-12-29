import type { Metadata } from "next";
import { requireAdminPage } from "@/lib/admin/auth";
import { HttpError } from "@/lib/http";
import { formatInr } from "@/lib/pricing";
import { CreateEvent } from "@/components/tournament/CreateEvent";
import { getCommunities } from "@/lib/data";
import { getTournamentSetup } from "@/lib/tournament/event";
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
  return <div className="p-4 sm:p-8">
    <h1 className="text-2xl font-bold text-white">{TOURNAMENT.name} registrations</h1>
    {setup.hasEvent ? <a className="button-secondary mt-4" href={`/organizer/events/${TOURNAMENT_ID}`}>Manage event, codes and check-in</a> : <CreateEvent clubs={clubs} />}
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
        {row.partnerIds.map(item => <p key={item.index}><a className="inline-block py-2 font-semibold text-velocity underline" href={`/api/admin/tournament/ids/${row.id}?partner=${item.index}`} target="_blank" rel="noreferrer">Open {item.name}’s ID photo</a>
          {item.read && <span className={item.read.dob === item.dob || (!item.read.dob && item.read.year === Number(item.dob.slice(0, 4))) ? "" : "text-amber-300"}> · read as {item.read.dob ?? `born ${item.read.year}`}{item.read.dob && item.read.dob !== item.dob ? `, entered ${item.dob}` : ""}</span>}</p>)}
      </li>)}</ul>
      {!rows.length && <p className="mt-6 text-text-secondary">No registrations yet.</p>}
    </>}
  </div>;
}
