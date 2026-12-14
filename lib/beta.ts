/**
 * The Android beta of the Dot fit app, offered at /beta. Each new build: upload the APK to a GitHub release
 * (tag app-beta-<version>) and update this file: version, date, size and checksum. Phones on this build also get
 * over-the-air updates for app changes that need no new APK.
 */
export const BETA = {
  version: "1.0.0-beta.2",
  released: "2026-12-15",
  sizeMb: 92,
  sha256: "16b5f0062dffede6c8a3afd57614ac5e2c6c8158f44ba1642cfa558a998e106c",
  url: "https://github.com/Amberon-voldi/noida.fit/releases/download/app-beta-1.0.0-beta.2/dotfit-beta.apk",
  minAndroid: "Android 7.0",
  feedbackEmail: "hello@noida.fit",
  whatsNew: [
    "Photo uploads fixed: profile photos, banners and post photos upload reliably, even big ones",
    "Snap to map: your recorded route follows the roads and paths you actually ran",
    "Steps and cadence while you run or walk",
    "Seven story sticker designs, with your choice of stats and four colours",
    "The live map fills the whole card while you record",
    "Your profile on the You tab, posts with reactions, streaks, the weekly recap and the widget",
  ],
  pleaseTry: [
    "Change your profile photo and banner, and post a photo",
    "Record a walk with Snap to map on, then check the route and your steps",
    "Share it to your Instagram story with a new sticker design",
    "Sign in with Google or your email, and check your .fit ID and its check-in QR",
    "Follow a friend, post something, and react to their posts",
  ],
  knownIssues: [
    "Android only for now; the iPhone beta comes later",
    "Notifications from the server don't reach phones yet",
    "Android may warn that the app isn't from the Play Store: that's expected for a beta",
  ],
} as const;
