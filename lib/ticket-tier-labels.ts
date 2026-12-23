import { formatInr } from "./pricing";

/**
 * Browser-side ticket type helpers, kept free of zod so event pages don't ship the validation library.
 * The schema that checks these lives in ./ticket-tiers.
 */
export const MAX_TICKET_TIERS = 10;

export interface TicketTier {
  id: string;
  name: string;
  /** Whole rupees. */
  price: number;
  description?: string;
}

/** "₹249", or "From ₹249" when types differ in price. */
export function tierPriceLabel(tiers: TicketTier[], fallback: string): string {
  if (!tiers.length) return fallback;
  const prices = tiers.map(tier => tier.price);
  const min = Math.min(...prices);
  return `${Math.max(...prices) > min ? "From " : ""}${formatInr(min * 100)}`;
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
