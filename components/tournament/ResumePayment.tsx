"use client";

import { useState } from "react";
import { openGateway, send } from "./gateway";

export function ResumePayment({ id, label }: { id: string; label: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pay() {
    setPending(true); setError(null);
    try { openGateway(await send("/api/tournament/pay", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) })); }
    catch (problem) { setError((problem as Error).message); setPending(false); }
  }
  return <div><button type="button" className="wr-button" disabled={pending} onClick={pay}>{pending ? "Opening PayU…" : label}</button>{error && <p className="wr-problem" role="alert">{error}</p>}</div>;
}
