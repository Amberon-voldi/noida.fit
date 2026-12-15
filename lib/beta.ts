/**
 * The Android beta of the Dot fit app, offered at /beta. Each new build: upload the APK to a GitHub release
 * (tag app-beta-<version>) and update this file: version, date, size and checksum. Phones on this build also get
 * over-the-air updates for app changes that need no new APK.
 */
export const BETA = {
  version: "1.0.0-beta.3",
  released: "2026-12-15",
  sizeMb: 63,
  sha256: "3d553216e7c043ff45f328e2e6e988d3405dfd071014c36ccc871f568cf28eff",
  url: "https://github.com/Amberon-voldi/noida.fit/releases/download/app-beta-1.0.0-beta.3/dotfit-beta.apk",
  minAndroid: "Android 7.0",
  feedbackEmail: "hello@noida.fit",
  whatsNew: [
    "Notifications: kudos, comments, follows and booking reminders now reach your phone",
    "A smaller download: 63 MB, down from 92 MB",
    "Steps leaderboard for the week, step challenges for clubs, and steps in your weekly recap",
    "Your route snaps to the roads live while you record, not just when you finish",
    "A faster, smoother feed, and photos that load quicker on mobile data",
    "Photo uploads, story stickers, streaks, the weekly recap and the widget from earlier betas",
  ],
  pleaseTry: [
    "Allow notifications, then have a friend give you kudos or comment on your post",
    "Record a walk and watch the line follow the road as you go",
    "Open the leaderboard and switch to Steps",
    "Scroll far down the feed and check it stays smooth",
    "Change your profile photo and banner, and post a photo",
  ],
  knownIssues: [
    "Android only for now; the iPhone beta comes later",
    "Needs a 64-bit phone (almost every Android phone from 2017 on)",
    "Android may warn that the app isn't from the Play Store: that's expected for a beta",
  ],
} as const;
