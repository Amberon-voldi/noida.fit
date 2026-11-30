/** Which Get ticket flourish an event plays (components/participation/LaserBurst.tsx). Plain module: the event page calls it on the server. */
export type BurstTheme = "laser" | "sunset" | "run" | "rave";

/** The flourish an event plays: its tag ("laser-tag", "theme-sunset", "theme-run", "theme-rave"), else a guess from its title and category. */
export function burstThemeFor(event: { tags?: string[]; title?: string; category?: string }): BurstTheme | null {
  const tags = (event.tags ?? []).map(tag => tag.toLowerCase());
  if (tags.includes("laser-tag")) return "laser";
  for (const theme of ["sunset", "run", "rave"] as const) if (tags.includes(`theme-${theme}`)) return theme;
  const title = (event.title ?? "").toLowerCase();
  if (/sundown|sunset|golden hour/.test(title)) return "sunset";
  if (/rave|party|disco|dj/.test(title)) return "rave";
  if (event.category === "running" || /\brun\b|marathon|5k|10k/.test(title)) return "run";
  return null;
}
