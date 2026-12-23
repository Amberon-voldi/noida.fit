import { PartyPopper } from "lucide-react";
import { YouWereThere } from "./YouWereThere";
import { optimizedMediaUrl } from "@/lib/media";

/** After the event: how many came, the organizer's photos, and a nod to everyone who was there. */
export function EventRecap({ eventId, title, checkedIn, going, photos }: { eventId: string; title: string; checkedIn: number; going: number; photos: string[] }) {
  return <section aria-labelledby="recap-heading" className="recap-card overflow-hidden rounded-2xl border border-velocity/40 bg-gradient-to-br from-velocity/15 via-surface to-surface p-5 sm:p-6">
    <p className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-widest text-velocity"><PartyPopper size={15} aria-hidden="true" />That’s a wrap</p>
    <h2 id="recap-heading" className="mt-2 text-2xl font-extrabold tracking-tight text-white">{title} is done!</h2>
    <dl className="mt-4 flex flex-wrap gap-6">
      {checkedIn > 0 && <div><dt className="text-xs text-text-secondary">Showed up</dt><dd className="text-3xl font-extrabold text-white">{checkedIn}</dd></div>}
      {going > 0 && <div><dt className="text-xs text-text-secondary">Booked</dt><dd className="text-3xl font-extrabold text-white">{going}</dd></div>}
    </dl>
    <YouWereThere eventId={eventId} total={Math.max(0, (checkedIn || going) - 1)} />
    {photos.length > 0 && <ul className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Photos from the event">
      {photos.map((photo, index) => <li key={photo} className={index === 0 ? "col-span-2 row-span-2 sm:col-span-2" : ""}>
        <a href={photo} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl">
          {/* eslint-disable-next-line @next/next/no-img-element -- organizer uploads, resized by the image optimizer */}
          <img src={optimizedMediaUrl(photo, index === 0 ? 828 : 384)} alt={`Photo ${index + 1} from ${title}`} loading="lazy" className="aspect-square h-full w-full object-cover transition-transform duration-300 hover:scale-105" />
        </a>
      </li>)}
    </ul>}
  </section>;
}
