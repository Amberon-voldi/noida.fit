/**
 * The .fit app's community routes (lib/community/*, the app's docs/community-api.md). Every one answers
 * 503 FEATURE_OFF until its private tables are configured (npm run appwrite:community) so the app hides it.
 * Errors are `{ error, code, details? }`; validation is 400 VALIDATION with details.fields; 429 RATE_LIMITED
 * carries details.retryAfter. Lists take ?cursor=&limit= (20 by default, 50 at most; cursors last 24 h, then
 * 400 CURSOR_EXPIRED).
 */
export const communityEndpointGuide = [
  ["POST", "/api/app/activities", "Member (.fit app)", "Upload a recorded activity (run, ride, walk): encoded polyline route with per-point times and altitudes, up to 5,000 points and 256 KB, started within the last 30 days (400 TOO_OLD). Idempotent on the app's clientId: 201 created, or 200 with the stored copy on a replay. The server recomputes distance, moving time and elevation from the route. Optional eventId links it to a session the member had a confirmed spot for (400 LINK_INVALID otherwise) and computes presence (“Recorded at the session”, never attendance). 50 uploads an hour. Needs the member activities and community settings tables."],
  ["GET", "/api/app/activities", "Member (.fit app)", "My activities, newest first, as summaries with a ≤100-point route preview."],
  ["GET", "/api/app/activities/[id]", "Optional (.fit app)", "One activity as this viewer may see it: visibility (everyone, followers, only me), private profiles, blocks and minors' rules apply; anything else is 404 NOT_FOUND. Anyone but the owner gets the route trimmed: points inside the owner's privacy zones (plus a random 0–100 m fixed per activity) and the first and last 200 m are cut, at read time."],
  ["PATCH", "/api/app/activities/[id]", "Owner (.fit app)", "Change title, visibility, sport (stats recomputed) or the session link (eventId, or null to unlink; presence re-checked)."],
  ["DELETE", "/api/app/activities/[id]", "Owner (.fit app)", "Hard delete: route, stats, kudos and comments; it leaves session posts, challenges and feeds."],
  ["GET", "/api/app/me/privacy-zones", "Member (.fit app)", "My privacy zones (centre and 200/400/800 m radius). Never sent to anyone else."],
  ["PUT", "/api/app/me/privacy-zones", "Member (.fit app)", "Replace my privacy zones: `{ zones: [{ id?, lat, lng, radiusM }] }`, up to 3. Applies to past activities too."],
  ["GET", "/api/app/me/community-settings", "Member (.fit app)", "My community settings: defaultActivityVisibility (followers), activitySync (off until the member turns it on), appearInSessionPosts, discoverable, commentsFrom and notify toggles."],
  ["PATCH", "/api/app/me/community-settings", "Member (.fit app)", "Change any community setting; the rest stay. A minor's default visibility is capped at followers."],
] as const;
