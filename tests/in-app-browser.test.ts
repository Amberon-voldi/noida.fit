import assert from "node:assert/strict";
import test from "node:test";
import { detectInAppBrowser, externalBrowserUrl, openOutsideHint } from "../lib/in-app-browser";

const UA = {
  instagramAndroid: "Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 Instagram 360.0.0.30.109 Android (34/14; 480dpi; 1080x2340; samsung; SM-S918B; dm3q; qcom; en_IN; 672535977)",
  instagramIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.32.111 (iPhone15,2; iOS 18_1; en_IN; en; scale=3.00; 1179x2556; 674117118)",
  facebookIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.43.109;FBBV/612345678;FBDV/iPhone14,5;FBMD/iPhone;FBSN/iOS;FBSV/17.5;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5]",
  facebookAndroid: "Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.48.79;]",
  linkedIn: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29.8",
  webview: "Mozilla/5.0 (Linux; Android 12; RMX3371 Build/SKQ1.210216.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36",
  chromeAndroid: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  safariIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  desktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

test("app browsers are spotted by name, with the phone's OS", () => {
  assert.deepEqual(detectInAppBrowser(UA.instagramAndroid), { app: "Instagram", os: "android" });
  assert.deepEqual(detectInAppBrowser(UA.instagramIos), { app: "Instagram", os: "ios" });
  assert.deepEqual(detectInAppBrowser(UA.facebookIos), { app: "Facebook", os: "ios" });
  assert.deepEqual(detectInAppBrowser(UA.facebookAndroid), { app: "Facebook", os: "android" });
  assert.deepEqual(detectInAppBrowser(UA.linkedIn), { app: "LinkedIn", os: "ios" });
  assert.deepEqual(detectInAppBrowser(UA.webview), { app: "this app", os: "android" });
});

test("normal browsers are left alone", () => {
  for (const ua of [UA.chromeAndroid, UA.safariIos, UA.desktop, "", null, undefined]) assert.equal(detectInAppBrowser(ua), null);
});

test("the way out is an Android intent for the default browser, or Safari's scheme on iPhone", () => {
  const page = "https://noida.fit/event/doomverse-fit-fest?book=1";
  assert.equal(externalBrowserUrl(page, "android"), "intent://noida.fit/event/doomverse-fit-fest?book=1#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end");
  assert.equal(externalBrowserUrl(page, "ios"), "x-safari-https://noida.fit/event/doomverse-fit-fest?book=1");
  assert.equal(externalBrowserUrl(page, "other"), null);
  assert.equal(externalBrowserUrl("http://noida.fit/x", "android"), null);
  assert.equal(externalBrowserUrl("javascript:alert(1)", "ios"), null);
  assert.equal(externalBrowserUrl("not a url", "android"), null);
});

test("the menu hint names the app", () => {
  assert.match(openOutsideHint({ app: "Instagram", os: "ios" }), /Instagram’s menu.*Open in external browser/);
  assert.match(openOutsideHint({ app: "this app", os: "android" }), /the app’s menu.*Open in browser/);
});
