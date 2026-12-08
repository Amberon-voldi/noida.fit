"use client";

import { useSyncExternalStore } from "react";
import { detectInAppBrowser, externalBrowserUrl, type InAppBrowser } from "@/lib/in-app-browser";

let cached: { ua: string; browser: InAppBrowser | null } | null = null;
function snapshot(): InAppBrowser | null {
  const ua = navigator.userAgent;
  if (cached?.ua !== ua) cached = { ua, browser: detectInAppBrowser(ua) };
  return cached.browser;
}
const subscribe = () => () => {};

/** The Android in-app browser (Instagram, Facebook…) this page is open in, or null (also on iPhone). Always null on the server and the first paint. */
export function useInAppBrowser(): InAppBrowser | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

/** Sends the page at `path` (same site) to the phone's default browser. False when there's no link to try (the member uses the app's menu). */
export function openOutside(browser: InAppBrowser, path: string): boolean {
  const link = externalBrowserUrl(new URL(path, window.location.origin).toString());
  if (!link) return false;
  window.location.href = link;
  return true;
}
