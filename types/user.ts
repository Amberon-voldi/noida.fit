/** Browser-safe Fitness ID. No auth user id, email, credentials, or private history. */
export interface FitnessProfile {
  /** Random public Fitness ID, never the Appwrite account id. */
  id: string;
  name: string;
  slug: string;
  handle: string;
  cardNumber: string;
  joinedAt: string;
  bio?: string;
  avatarUrl?: string;
  /** The member's uploaded profile banner (a /media path); the app draws one when absent. */
  bannerUrl?: string;
  city: string;
  visibility: "public" | "private";
  showActivity: boolean;
  showCommunities: boolean;
  communityMemberships: string[];
  stats: {
    verifiedActivities?: number | null;
    eventsAttended: number | null;
    communitiesJoined: number | null;
    streakWeeks: number | null;
  };
}

export interface ProfileSettings {
  username: string;
  displayName: string;
  bio: string;
  city: string;
  visibility: "public" | "private";
  showActivity: boolean;
  showCommunities: boolean;
  notifications: boolean;
}

/**
 * Optional public displays, kept in the member's private account prefs (not the profile row). Both
 * default off. Wherever they apply, a member is shown only as first name + last initial.
 */
export interface PublicDisplayPrefs {
  /** "Show my first name and initial on events I'm going to." */
  showGoing: boolean;
  /** "Show me on leaderboards." */
  showLeaderboard: boolean;
}
