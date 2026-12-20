import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { installAppwrite, member, rejectsWith, resetDb, rowsOf, seed, seedEvent, viewer } from "./community-harness";

let posts: typeof import("../lib/community/member-posts");
let feed: typeof import("../lib/community/feed");
let engagement: typeof import("../lib/community/engagement");
let social: typeof import("../lib/community/social");
let restore: () => void;

before(async () => {
  restore = installAppwrite();
  posts = await import("../lib/community/member-posts");
  feed = await import("../lib/community/feed");
  engagement = await import("../lib/community/engagement");
  social = await import("../lib/community/social");
});
after(() => restore());

beforeEach(async () => {
  await resetDb();
  for (const name of ["asha", "ravi", "mia", "stranger"]) member(name);
  member("priya", { visibility: "private" });
  seedEvent("ev1", Date.now() - 5 * 3_600_000, Date.now() - 4 * 3_600_000);
});

const write = (who: string, body = `${who} says hi`, extra: Record<string, unknown> = {}) =>
  posts.createMemberPost(viewer(who), { clientId: `c-${who}-${body.length}`, body, ...extra });
const feedPosts = async (who: string) => (await feed.getFeed(viewer(who), null, 50)).items.filter(item => item.kind === "post");

/** Follow and have the request accepted: every follow is a request now. */
const befriend = async (follower: string, followee: string) => { await social.follow(viewer(follower), followee); await social.acceptFollowRequest(viewer(followee), follower); };

test("a post is idempotent on clientId and needs text or a photo", async () => {
  const first = await write("asha");
  assert.equal(first.created, true);
  assert.equal(first.post.author.username, "asha");
  assert.equal(first.post.mine, true);
  const again = await write("asha");
  assert.equal(again.created, false);
  assert.equal(again.post.id, first.post.id);
  await rejectsWith(posts.createMemberPost(viewer("asha"), { clientId: "c-empty", body: "  " }), "VALIDATION");
  await rejectsWith(posts.createMemberPost(viewer("asha"), { clientId: "c-photo", body: "", photos: ["https://evil.example/x.png"] }), "VALIDATION");
  const photo = await posts.createMemberPost(viewer("asha"), { clientId: "c-photo2", body: "", photos: ["/media/abc123"] });
  assert.deepEqual(photo.post.photos, ["/media/abc123"]);
});

test("a tagged session is looked up on the server", async () => {
  const { post } = await write("asha", "great run", { eventSlug: "ev1-slug" });
  assert.deepEqual(post.link, { eventSlug: "ev1-slug", eventTitle: "Session ev1", clubName: "Dawn Runners" });
  await rejectsWith(write("asha", "nope", { eventSlug: "missing" }), "EVENT_NOT_FOUND");
});

test("followers and clubmates see a public member's post; strangers don't; it shows under its author, not the viewer", async () => {
  await write("asha");
  assert.equal((await feedPosts("asha")).length, 1, "the author sees their own");
  assert.equal((await feedPosts("stranger")).length, 0);
  await befriend("ravi", "asha");
  const ravi = await feedPosts("ravi");
  assert.equal(ravi.length, 1);
  assert.equal(ravi[0]!.reason, "following");
  assert.equal(ravi[0]!.kind === "post" && ravi[0]!.post.author.username, "asha");
  assert.equal(ravi[0]!.kind === "post" && ravi[0]!.post.mine, false);
  seed("memberships", { $id: "m1", userId: "asha", communityId: "club-dawn", status: "active", createdAt: new Date().toISOString() });
  seed("memberships", { $id: "m2", userId: "mia", communityId: "club-dawn", status: "active", createdAt: new Date().toISOString() });
  const mia = await feedPosts("mia");
  assert.equal(mia.length, 1);
  assert.equal(mia[0]!.reason, "club");
});

test("a private member's post reaches approved followers only, and blocking hides it", async () => {
  await write("priya");
  seed("memberships", { $id: "m1", userId: "priya", communityId: "club-dawn", status: "active", createdAt: new Date().toISOString() });
  seed("memberships", { $id: "m2", userId: "mia", communityId: "club-dawn", status: "active", createdAt: new Date().toISOString() });
  assert.equal((await feedPosts("mia")).length, 0, "clubmates don't see a private profile's posts");
  const { post } = await write("asha");
  await befriend("ravi", "asha");
  await social.block(viewer("asha"), "ravi");
  assert.equal((await feedPosts("ravi")).length, 0);
  await rejectsWith(posts.getMemberPost(viewer("ravi"), post.id), "NOT_FOUND");
});

test("kudos and comments on a post; only the author deletes it, and they go with it", async () => {
  const { post } = await write("asha");
  await rejectsWith(engagement.giveKudos(viewer("asha"), "member_post", post.id), "OWN_ACTIVITY");
  const { kudos } = await engagement.giveKudos(viewer("ravi"), "member_post", post.id);
  assert.equal(kudos.count, 1);
  await engagement.postComment(viewer("ravi"), "member_post", post.id, { body: "Nice!", clientId: "cm-1" });
  assert.equal((await posts.getMemberPost(viewer("mia"), post.id)).commentsCount, 1);
  assert.ok(rowsOf("notifications").some(row => row.userId === "asha" && row.kind === "comment" && row.path === `/post/${post.id}`));
  await rejectsWith(posts.deleteMemberPost(viewer("ravi"), post.id), "FORBIDDEN");
  await posts.deleteMemberPost(viewer("asha"), post.id);
  await rejectsWith(posts.getMemberPost(viewer("asha"), post.id), "NOT_FOUND");
  assert.equal(rowsOf("kudos").length, 0);
  assert.equal(rowsOf("comments").length, 0);
});

test("kudos come as reactions: fire by default, changeable, counted per reaction", async () => {
  const { post } = await write("asha");
  const first = await engagement.giveKudos(viewer("ravi"), "member_post", post.id);
  assert.equal(first.kudos.myReaction, "fire");
  const changed = await engagement.giveKudos(viewer("ravi"), "member_post", post.id, { reaction: "clap" });
  assert.equal(changed.kudos.count, 1, "changing a reaction is still one kudos");
  assert.equal(changed.kudos.myReaction, "clap");
  const both = await engagement.giveKudos(viewer("mia"), "member_post", post.id, { reaction: "strong" });
  assert.deepEqual(both.kudos.reactions, { fire: 0, strong: 1, clap: 1 });
  assert.equal(rowsOf("notifications").filter(row => row.userId === "asha" && row.kind === "kudos").length >= 1, true);
  await rejectsWith(engagement.giveKudos(viewer("mia"), "member_post", post.id, { reaction: "heart" }), "VALIDATION");
});

test("a profile lists its member's posts, newest first, to anyone who may see them", async () => {
  await write("asha", "first");
  await new Promise(resolve => setTimeout(resolve, 5));
  await write("asha", "second post");
  const page = await posts.listPersonPosts(viewer("stranger"), "asha", null, 20);
  assert.deepEqual(page.items.map(post => post.body), ["second post", "first"]);
  assert.equal(page.items[0].author.username, "asha");
  assert.equal(page.items[0].mine, false);
  const firstOnly = await posts.listPersonPosts(viewer("asha"), "asha", null, 1);
  assert.equal(firstOnly.items.length, 1);
  assert.equal(firstOnly.items[0].mine, true);
  assert.ok(firstOnly.nextCursor);
  assert.equal((await posts.listPersonPosts(viewer("asha"), "asha", firstOnly.nextCursor, 1)).items[0].body, "first");
  await write("priya");
  await rejectsWith(posts.listPersonPosts(viewer("stranger"), "priya", null, 20), "NOT_FOUND");
  await social.block(viewer("asha"), "ravi");
  await rejectsWith(posts.listPersonPosts(viewer("ravi"), "asha", null, 20), "NOT_FOUND");
});
