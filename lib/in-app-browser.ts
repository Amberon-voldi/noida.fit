/**
 * Instagram, Facebook, LinkedIn and the like open links in their own browser. It has none of the phone's
 * sign-ins, and Google often refuses to sign in there at all ("disallowed_useragent"). On Android these
 * helpers spot that browser and build a link that leaves it for the phone's default browser. iPhones are
 * left alone: no link reliably leaves an app's browser there. Safe on client and server.
 */

export interface InAppBrowser {
  /** The app's name as people know it ("Instagram"), or "this app" for an unnamed webview. */
  app: string;
}

const APPS: Array<[RegExp, string]> = [
  [/Instagram/i, "Instagram"],
  [/Barcelona/, "Threads"],
  [/FBAN|FBAV|FB_IAB|FBIOS|FB4A/, "Facebook"],
  [/Messenger/i, "Messenger"],
  [/LinkedInApp/i, "LinkedIn"],
  [/Snapchat/i, "Snapchat"],
  [/\bLine\//, "LINE"],
  [/Twitter/i, "X"],
  [/Pinterest/i, "Pinterest"],
];

/** The Android in-app browser a user agent belongs to, or null (a normal browser, or not Android). */
export function detectInAppBrowser(userAgent: string | null | undefined): InAppBrowser | null {
  if (!userAgent || !/Android/i.test(userAgent)) return null;
  const named = APPS.find(([pattern]) => pattern.test(userAgent));
  if (named) return { app: named[1] };
  // Any other app showing pages in a WebView ("; wv)"); Chrome Custom Tabs don't carry it.
  if (/; wv\)/.test(userAgent)) return { app: "this app" };
  return null;
}

/** An Android intent that opens `url` (absolute https) in the phone's default browser; null for anything else. */
export function externalBrowserUrl(url: string): string | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== "https:") return null;
  const rest = `${parsed.host}${parsed.pathname}${parsed.search}`;
  return `intent://${rest}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end`;
}

/** What to tap when the link can't leave by itself: the app's own menu. */
export function openOutsideHint(browser: InAppBrowser): string {
  const where = browser.app === "this app" ? "the app’s menu" : `${browser.app}’s menu`;
  return `Tap ⋮ in ${where} (top right), then “Open in browser”.`;
}
