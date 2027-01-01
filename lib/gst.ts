/** GST on event tickets. Prices already include it, so it's only ever broken out of what the buyer pays, never added. */
export const GST_PERCENT = 18;
export const GSTIN = "09HJKPP7351F1ZO";

/** Splits a GST-inclusive amount (paise) into the price before tax and the tax, which always add back up to it. */
export function gstIncluded(amount: number): { net: number; gst: number } {
  const net = Math.round(amount * 100 / (100 + GST_PERCENT));
  return { net, gst: amount - net };
}
