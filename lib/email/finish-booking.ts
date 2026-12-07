import { SITE_CONFIG } from "@/lib/config";
import { formatInr } from "@/lib/pricing";
import type { Event } from "@/types/event";

/** The reminder a member gets when they started paying for a ticket and didn't finish while their seat is still held. */
export interface FinishBookingInput {
  event: Pick<Event, "slug" | "title" | "date" | "startTime" | "venueName" | "sector">;
  name: string;
  /** Paise, the held price. */
  amount: number;
  /** When the hold runs out, as the member reads it ("6:42 pm"). */
  heldUntil: string;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value: string) => value.replace(/[&<>"']/g, character => ESCAPES[character]);
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function finishBookingEmail({ event, name, amount, heldUntil }: FinishBookingInput): { subject: string; preheader: string; html: string } {
  const link = `${SITE_CONFIG.url}/event/${encodeURIComponent(event.slug)}?book=1`;
  const first = escape(name.split(/\s+/)[0] || "there");
  const title = escape(event.title);
  const where = escape([event.venueName, event.sector].filter(Boolean).join(", "));
  const subject = `Your spot at ${event.title} is still held`;
  const preheader = `Finish booking by ${heldUntil}: one tap and you're in.`;
  const html = `<!doctype html><html><body style="margin:0;background:#f1f2f4;font-family:${SANS};color:#0b0f14">
<span style="display:none;max-height:0;overflow:hidden">${escape(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f2f4;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;border:1px solid #e5e7eb">
<tr><td style="padding:28px 28px 8px"><p style="margin:0;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#6b7280">NOIDA.FIT</p>
<h1 style="margin:12px 0 0;font-size:24px;line-height:1.25">Hi ${first}, your spot is waiting</h1>
<p style="margin:12px 0 0;font-size:15px;line-height:1.6;color:#3f4753">You started booking <strong style="color:#0b0f14">${title}</strong>${where ? ` at ${where}` : ""}, but the payment didn’t finish. We’re holding your seat until <strong style="color:#0b0f14">${escape(heldUntil)}</strong>.</p></td></tr>
<tr><td style="padding:20px 28px 8px"><a href="${link}" style="display:inline-block;background:#b5f043;color:#0b0f14;font-weight:800;font-size:16px;text-decoration:none;padding:14px 22px;border-radius:12px">Finish booking · ${escape(formatInr(amount))}</a></td></tr>
<tr><td style="padding:12px 28px 28px"><p style="margin:0;font-size:13px;line-height:1.6;color:#6b7280">If the payment failed, you can try again or use another UPI app or card. After ${escape(heldUntil)} the seat goes back on sale.</p></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, preheader, html };
}
