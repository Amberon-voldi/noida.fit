import Image from "next/image";
import { isMediaPath } from "@/lib/media";
import { listingPhoto } from "./CardMedia";

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase();

/** A club's own crest, or its initials on the activity tint. Decorative: the club's name is always shown beside it. */
export function CardCrest({ src, name, lifted = false }: { src?: string; name: string; lifted?: boolean }) {
  const crest = listingPhoto(src);
  return (
    <span aria-hidden="true" className={`listing-crest${lifted ? " listing-crest-lifted" : ""}`}>
      {crest ? <Image src={crest} alt="" fill sizes={lifted ? "56px" : "28px"} className="object-cover" unoptimized={isMediaPath(crest)} /> : initials(name)}
    </span>
  );
}
