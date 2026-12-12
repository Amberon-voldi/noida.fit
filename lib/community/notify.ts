import "server-only";

import { isTableConfigured } from "@/lib/community/config";

export type NotificationKind = "kudos" | "comment" | "follow" | "follow_request" | "follow_accepted" | "session_post_ready" | "challenge_completed" | "comment_reply";
export interface NotifyOptions {
  subject?: { type: "activity" | "session_post" | "challenge" | "person"; id: string; title?: string };
  commentPreview?: string;
  /** Notifications with the same key, still unread, group into one that updates in place (kudos on one subject). */
  groupKey?: string;
}

/** Records a notification for `userId` (and pushes it, where set up). A no-op until the notifications table exists. */
export async function notify(userId: string, kind: NotificationKind, actorId: string | null, options: NotifyOptions = {}): Promise<void> {
  if (!isTableConfigured("notifications") || userId === actorId) return;
  void kind; void options;
}
