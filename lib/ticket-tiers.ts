import { z } from "zod";
import { formatInr, MAX_TICKET_RUPEES } from "./pricing";

/**
 * Ticket types for a paid event (General, Full experience...). Each has its own whole-rupee price; the
 * event's `price` is kept at the cheapest one, so listings and older pages still show a real price. All
 * types share the event's capacity. A held or paid ticket records its type as a `;t=<id>` tag on its
 * paymentRef (with a coupon's `;c=<id>` after it), since the RSVP table has no column for it.
 */

export const MAX_TICKET_TIERS = 10;
const tierIdSchema = z.string().regex(/^[a-z0-9]{6}$/);

export const ticketTierSchema = z.object({
  id: tierIdSchema,
  name: z.string().trim().min(2).max(60),
  /** Whole rupees. */
  price: z.number().int().min(1).max(MAX_TICKET_RUPEES),
  description: z.string().trim().max(200).optional(),
}).strict();
export type TicketTier = z.infer<typeof ticketTierSchema>;

/** As the organizer edits them: a new type has no id yet. */
export const ticketTierInputSchema = ticketTierSchema.extend({ id: tierIdSchema.optional() });
export type TicketTierInput = z.infer<typeof ticketTierInputSchema>;

/** An event payload's ticket types, skipping anything that isn't one. */
export function tiersOf(payload: { tiers?: unknown }): TicketTier[] {
  if (!Array.isArray(payload.tiers)) return [];
  return payload.tiers.flatMap(item => { const parsed = ticketTierSchema.safeParse(item); return parsed.success ? [parsed.data] : []; });
}

/** Gives new types an id (random, unique within the event) and checks names are distinct. */
export function assignTierIds(inputs: TicketTierInput[], random: () => string): TicketTier[] {
  if (inputs.length > MAX_TICKET_TIERS) throw new Error(`Add at most ${MAX_TICKET_TIERS} ticket types`);
  const ids = new Set(inputs.flatMap(input => input.id ? [input.id] : []));
  const names = new Set<string>();
  return inputs.map(input => {
    const tier = ticketTierInputSchema.parse(input);
    const key = tier.name.toLowerCase();
    if (names.has(key)) throw new Error(`The ticket type “${tier.name}” is listed twice`);
    names.add(key);
    let id = tier.id;
    while (!id) { const candidate = random(); if (!ids.has(candidate)) { ids.add(candidate); id = candidate; } }
    return { id, name: tier.name, price: tier.price, ...(tier.description ? { description: tier.description } : {}) };
  });
}

/** "₹249", or "From ₹249" when types differ in price. */
export function tierPriceLabel(tiers: TicketTier[], fallback: string): string {
  if (!tiers.length) return fallback;
  const prices = tiers.map(tier => tier.price);
  const min = Math.min(...prices);
  return `${Math.max(...prices) > min ? "From " : ""}${formatInr(min * 100)}`;
}

/** The tags a ticket's paymentRef carries (";t=...;c=..."), from a hold, a PayU payment or a ticket a code made free only. */
export function ticketRefTags(paymentRef: string | undefined): string {
  if (!paymentRef || !(paymentRef.startsWith(";") || paymentRef.startsWith("payu:") || paymentRef.startsWith(`${FREE_COUPON_REF};`))) return "";
  return /(?:;[tc]=[a-z0-9]+)+$/.exec(paymentRef)?.[0] ?? "";
}
export const tierTag = (id: string) => `;t=${id}`;
/** The paymentRef of a ticket a discount code made free, before its tags: "coupon;t=<type>;c=<coupon>". */
export const FREE_COUPON_REF = "coupon";
export function tierIdOf(paymentRef: string | undefined): string | undefined {
  return /;t=([a-z0-9]{6})(?=;|$)/.exec(ticketRefTags(paymentRef))?.[1];
}

/**
 * Ticket types named "Team <side> · <pass>" (e.g. "Team Doom · Premium") that cover every side for every pass,
 * so checkout can ask two short questions, side then pass, instead of listing every combination.
 */
export interface TeamGrid { sides: string[]; passes: string[]; find: (side: string, pass: string) => TicketTier | undefined; sideOf: (id?: string) => string | undefined; passOf: (id?: string) => string | undefined }
export function teamGrid(tiers: TicketTier[]): TeamGrid | null {
  const parsed = tiers.map(tier => ({ tier, match: /^Team\s+(.+?)\s*[·|–-]\s*(.+)$/i.exec(tier.name.trim()) }));
  if (parsed.length < 2 || parsed.some(item => !item.match)) return null;
  const rows = parsed.map(({ tier, match }) => ({ tier, side: match![1].trim(), pass: match![2].trim() }));
  const sides = [...new Set(rows.map(row => row.side))], passes = [...new Set(rows.map(row => row.pass))];
  if (sides.length < 2 || rows.length !== sides.length * passes.length) return null;
  const find = (side: string, pass: string) => rows.find(row => row.side === side && row.pass === pass)?.tier;
  if (sides.some(side => passes.some(pass => !find(side, pass)))) return null;
  return { sides, passes, find, sideOf: id => rows.find(row => row.tier.id === id)?.side, passOf: id => rows.find(row => row.tier.id === id)?.pass };
}
