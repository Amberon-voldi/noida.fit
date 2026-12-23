"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type ComponentProps } from "react";
import type { TicketCheckout as Checkout } from "./TicketCheckout";

const loadCheckout = () => import("./TicketCheckout");
const TicketCheckout = dynamic(() => loadCheckout().then(module => module.TicketCheckout), { ssr: false });

/**
 * The checkout sheet's code stays off the event page's first load: it is fetched once the browser is idle
 * (so tapping Get tickets is still instant), and mounted the first time the sheet opens.
 */
export function LazyTicketCheckout(props: ComponentProps<typeof Checkout>) {
  const [used, setUsed] = useState(props.open);
  if (props.open && !used) setUsed(true);
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 2000));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const handle = idle(() => { void loadCheckout(); });
    return () => cancel(handle);
  }, []);
  return used ? <TicketCheckout {...props} /> : null;
}
