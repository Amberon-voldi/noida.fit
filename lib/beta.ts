/**
 * The Android beta of the Dot fit app, offered at /beta. Each new build: upload the APK to a GitHub release
 * (tag app-beta-<version>) and update this file: version, date, size and checksum. Phones on this build also get
 * over-the-air updates for app changes that need no new APK.
 */
export const BETA = {
  version: "1.0.0-beta.1",
  released: "2026-12-15",
  sizeMb: 92,
  sha256: "599e514158e4877a7a6bd20cb61f092da1a8c50bddd2616540fd62e550f1907a",
  url: "https://github.com/Amberon-voldi/noida.fit/releases/download/app-beta-1.0.0-beta.1/dotfit-beta.apk",
  minAndroid: "Android 7.0",
  feedbackEmail: "hello@noida.fit",
  whatsNew: [
    "Your profile on the You tab, with your banner, photo and .fit card one tap away",
    "Change your profile photo and banner",
    "Posts from the people you follow and your clubmates, with 🔥 💪 👏 reactions",
    "Record runs, walks and rides, and share them as transparent story stickers",
    "Streaks, a weekly recap, challenges and the leaderboard",
    "A home-screen widget with your streak, next session and .fit ID",
  ],
  pleaseTry: [
    "Sign in with Google or your email, and check your .fit ID and its check-in QR",
    "Record a short walk, then share it to your Instagram story",
    "Follow a friend, post something, and react to their posts",
    "Add the Dot fit widget to your home screen",
    "Book a session, and check in at it with your QR",
  ],
  knownIssues: [
    "Android only for now; the iPhone beta comes later",
    "Notifications from the server don't reach phones yet",
    "Android may warn that the app isn't from the Play Store: that's expected for a beta",
  ],
} as const;
