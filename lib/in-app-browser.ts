/**
 * Instagram, Facebook, LinkedIn and the like open links in their own browser. It has none of the phone's
 * sign-ins, and Google often refuses to sign in there at all ("disallowed_useragent"). These helpers spot
 * that browser and build links that leave it for the phone's own browser. Safe on client and server.
 */

export type InAppOs = "android" | "ios" | "other";

export interface InAppBrowser {
  /** The app's name as people know it ("Instagram"), or "this app" for an unnamed Android webview. */
  app: string;
  os: InAppOs;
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

/** The in-app browser a user agent belongs to, or null for a normal browser. */
export function detectInAppBrowser(userAgent: string | null | undefined): InAppBrowser | null {
  if (!userAgent) return null;
  const os: InAppOs = /Android/i.test(userAgent) ? "android" : /iPhone|iPad|iPod/i.test(userAgent) ? "ios" : "other";
  const named = APPS.find(([pattern]) => pattern.test(userAgent));
  if (named) return { app: named[1], os };
  // Any other Android app showing pages in a WebView ("; wv)"); Chrome Custom Tabs don't carry it.
  if (os === "android" && /; wv\)/.test(userAgent)) return { app: "this app", os };
  return null;
}

/**
 * A link that opens `url` (absolute https) outside the in-app browser: an Android intent for the phone's
 * default browser, or Safari's own scheme on iPhone (iOS 17+; older iPhones ignore it). Null elsewhere.
 */
export function externalBrowserUrl(url: string, os: InAppOs): string | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== "https:") return null;
  const rest = `${parsed.host}${parsed.pathname}${parsed.search}`;
  if (os === "android") return `intent://${rest}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end`;
  if (os === "ios") return `x-safari-https://${rest}`;
  return null;
}

/** What to tap when the link can't leave by itself: the app's own menu. */
export function openOutsideHint(browser: InAppBrowser): string {
  const where = browser.app === "this app" ? "the app’s menu" : `${browser.app}’s menu`;
  if (browser.os === "ios") return `Tap ••• in ${where} (top right), then “Open in external browser” or “Open in Safari”.`;
  return `Tap ⋮ in ${where} (top right), then “Open in browser”.`;
}
