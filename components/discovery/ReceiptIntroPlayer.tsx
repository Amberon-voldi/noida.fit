"use client";

import { useLayoutEffect } from "react";
import { playReceiptIntro } from "@/lib/receipt-intro";

/** Arriving from another page of the site, the inline script doesn't run: play it here (once per session either way). */
export function ReceiptIntroPlayer({ introKey }: { introKey: string }) {
  useLayoutEffect(() => { playReceiptIntro(introKey, document.querySelector<HTMLElement>(".receipt-intro")); }, [introKey]);
  return null;
}
