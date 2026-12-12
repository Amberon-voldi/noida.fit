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
  ["POST", "/api/app/me/offline-pass", "Member (.fit app)", "Issue an offline .fit pass: `{ devicePublicKey, deviceName? }` (the install's Ed25519 public key). Returns `{ pass: { token, qr: \"NF-PASS:1.<payload>.<sig>\", kid, notBefore, expiresAt } }`, valid 14 days and signed with OFFLINE_PASS_SIGNING_KEYS; the app adds a fresh device proof to the QR every 30 s. 10 a day. Needs the offline passes and offline check-ins tables and the signing keys, else 503 FEATURE_OFF."],
  ["DELETE", "/api/app/me/offline-pass", "Member (.fit app)", "Revoke one pass (`{ jti }`) or every pass of mine (no body). A password change and an admin's revoke-sessions also revoke every pass."],
  ["GET", "/api/app/organizer/checkin-key?since=", "Anyone who organizes something (.fit app)", "Public verification keys (current and next) and revoked passes and members since the cursor, for scanners verifying offline for up to 72 hours. 403 FORBIDDEN for non-organizers."],
  ["GET", "/api/app/organizer/events/[eventId]/roster", "Event organizer or admin (.fit app)", "The guest list for offline scanning: member IDs, names, avatars, spots, amount due, check-in times, guest passes and the walk-in price; no emails or phone numbers. ETag / If-None-Match (304)."],
  ["POST", "/api/app/organizer/events/[eventId]/checkins/batch", "Event organizer or admin (.fit app)", "Upload up to 500 offline scans (`NF-PASS`, guest pass or spot number). The server re-verifies each at its scan time: idempotent per (deviceId, clientId); an existing check-in keeps the earliest time (duplicate); outside the window ± 15 min is rejected CHECKIN_CLOSED; a pass revoked before the scan needs review; full sessions and unpaid tickets with nothing collected need review. Accepted scans store deviceId and scannedAt. 409 BATCH_TOO_LATE more than 72 h after the end; 413 over 500 items."],
  ["POST", "/api/app/people/[username]/follow", "Member (.fit app)", "Follow a person: following, or requested for a private profile or a minor (they approve). 400 CANNOT_FOLLOW_SELF; 429 FOLLOW_LIMIT over 200 a day; blocked either way is 404 NOT_FOUND. Separate from following clubs. Needs the follows, blocks and reports tables."],
  ["DELETE", "/api/app/people/[username]/follow", "Member (.fit app)", "Unfollow, or cancel a request."],
  ["GET", "/api/app/people/[username]/followers", "Optional (.fit app)", "A person's approved followers as PersonCards (followState, followsYou). Private profiles: only the owner and approved followers, else 404. People either side has blocked are left out."],
  ["GET", "/api/app/people/[username]/following", "Optional (.fit app)", "Who a person follows, with the same rules as their followers list."],
  ["GET", "/api/app/people/[username]/activities", "Optional (.fit app)", "A person's activities this viewer may see (visibility, private profile, blocks, minors), newest first, routes trimmed. 404 for a private profile (unless an approved follower) or a block."],
  ["POST", "/api/app/people/[username]/block", "Member (.fit app)", "Block: removes follows both ways and kudos between the two; each disappears from the other's feed, comments, suggestions, kudos lists, session-post attendees and profile lookups. The blocked person isn't told. Check-in and bookings are unaffected. 400 CANNOT_BLOCK_SELF."],
  ["DELETE", "/api/app/people/[username]/block", "Member (.fit app)", "Unblock (follows aren't restored)."],
  ["GET", "/api/app/me/blocked", "Member (.fit app)", "People I've blocked."],
  ["GET", "/api/app/me/follow-requests", "Member (.fit app)", "People asking to follow me."],
  ["POST", "/api/app/me/follow-requests/[username]", "Member (.fit app)", "Accept a follow request (they're notified)."],
  ["DELETE", "/api/app/me/follow-requests/[username]", "Member (.fit app)", "Decline a follow request (they aren't told)."],
  ["DELETE", "/api/app/me/followers/[username]", "Member (.fit app)", "Remove one of my followers."],
  ["POST", "/api/app/reports", "Member (.fit app)", "Report a comment, activity, session post or person: `{ subjectType, subjectId, reason, note? }` (for a person, subjectId is their username). Stored for the admin queue with a snapshot of the subject; idempotent per reporter and subject; 20 a day. 3 different reporters hide a comment until an admin reviews it. 404 for anything the reporter can't see."],
] as const;
