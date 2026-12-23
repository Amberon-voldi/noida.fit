import type { ReactNode } from "react";
import { SiteImage } from "@/components/ui/SiteImage";
import { BadgeCheck } from "lucide-react";
import { ListingImage } from "@/components/discovery/ListingImage";
import { listingPhoto } from "@/components/cards/CardMedia";
import { isMediaPath, optimizedMediaUrl } from "@/lib/media";

interface DetailHeroProps {
  /** Banner image; without one an illustrative photo for the category is shown. */
  image?: string;
  category?: string;
  title: string;
  /** Square logo that sits half on the banner, e.g. a club crest. Only site-hosted images are shown. */
  logo?: string;
  logoAlt?: string;
  /** Shows a verified badge after the title. */
  verified?: boolean;
  verifiedLabel?: string;
  /** Chips, details and actions under the title. */
  children?: ReactNode;
  /** Show the banner whole at its own shape (the page sets --hero-ratio). */
  fit?: boolean;
}

/**
 * The banner itself; BioIntro renders a second copy so its event pass can land on identical pixels.
 * `fit` shows the whole image at its own shape (the page sets --hero-ratio, see .hero-fit in globals.css),
 * over a blurred copy of itself that fills the sides; otherwise the image is cropped to the banner.
 */
export function HeroBanner({ image, category, alt, fit = false }: { image?: string; category?: string; alt: string; fit?: boolean }) {
  const backdrop = fit && isMediaPath(image) ? optimizedMediaUrl(image!, 64) : null;
  return <div className="detail-hero" data-fit={fit ? "" : undefined}>
    {/* eslint-disable-next-line @next/next/no-img-element -- a tiny, blurred decorative copy */}
    {backdrop && <img className="detail-hero-backdrop" src={backdrop} alt="" aria-hidden="true" />}
    <div className="detail-hero-media"><ListingImage src={image} category={category} alt={alt} hero sizes="100vw" /></div>
    <div className="detail-hero-shade" aria-hidden="true" />
  </div>;
}

/**
 * Full-bleed banner for club, place and event pages. Directly under the navbar it slides beneath
 * the (then transparent) navbar (see .detail-hero in globals.css); the logo and title sit just
 * below the banner, straddling the hero's bottom edge.
 */
export function DetailHero({ image, category, title, logo, logoAlt, verified = false, verifiedLabel = "Verified", children, fit = false }: DetailHeroProps) {
  const crest = listingPhoto(logo);
  return <header className="detail-hero-header">
    <HeroBanner image={image} category={category} alt={title} fit={fit} />
    <div className="detail-hero-body mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
      <div className="detail-hero-identity">
        {crest && <SiteImage src={crest} alt={logoAlt ?? `${title} logo`} width={112} height={112} className="detail-hero-logo" />}
        <h1 className="detail-hero-title">{title}{verified && <>{"\u00a0"}<span role="img" aria-label={verifiedLabel} title={verifiedLabel} className="detail-hero-verified"><BadgeCheck aria-hidden="true" /></span></>}</h1>
      </div>
      {children && <div className="detail-hero-details">{children}</div>}
    </div>
  </header>;
}
