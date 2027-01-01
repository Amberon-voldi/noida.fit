import type { CSSProperties, ReactNode } from "react";
import { optimizedMediaUrl } from "@/lib/media";
import { playReceiptIntro, RECEIPT_STRIPS, type ReceiptArt } from "@/lib/receipt-intro";
import { ReceiptIntroPlayer } from "./ReceiptIntroPlayer";
import "./receipt-intro.css";

/** Each strip hangs from the one above it, so bending one carries everything below. */
function Strip({ index }: { index: number }): ReactNode {
  return <span className="ri-strip" style={{ "--strip": index } as CSSProperties}>
    <span className="ri-face" /><span className="ri-shade" />
    {index + 1 < RECEIPT_STRIPS && <Strip index={index + 1} />}
  </span>;
}

/** A receipt-flyer event's entrance (lib/receipt-intro.ts). `flyer` is the event's banner, a 4:5 poster. */
export function ReceiptIntro({ id, art, flyer }: { id: string; art: ReceiptArt; flyer: string }) {
  const key = `receipt-intro:${id}`;
  return <>
    <link rel="preload" as="image" href={art.receipt} fetchPriority="high" />
    <div className="receipt-intro" aria-hidden="true" data-receipt={art.receipt} style={{ "--receipt": `url("${art.receipt}")`, "--strips": RECEIPT_STRIPS } as CSSProperties} suppressHydrationWarning>
      <div className="ri-stage"><div className="ri-stripes" /></div>
      <div className="ri-stage"><div className="ri-poster">
        <span className="ri-shadow" />
        <span className="ri-paper"><Strip index={0} /></span>
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative cut-out */}
        <img className="ri-drink" src={art.drink} alt="" />
        {/* eslint-disable-next-line @next/next/no-img-element -- the banner again, to land on */}
        <img className="ri-flyer" src={optimizedMediaUrl(flyer, 1080)} alt="" />
      </div></div>
      <span className="ri-skip">Tap to skip</span>
    </div>
    <script dangerouslySetInnerHTML={{ __html: `(${playReceiptIntro.toString()})(${JSON.stringify(key)})` }} />
    <ReceiptIntroPlayer introKey={key} />
  </>;
}
