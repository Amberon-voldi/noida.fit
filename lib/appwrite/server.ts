import "server-only";

import { cache } from "react";
import { Account, Client, Databases, Users } from "node-appwrite";
import { AppwriteException } from "node-appwrite";
import { cookies, headers } from "next/headers";
import { bearerSessionSecret } from "@/lib/app-session";
import { rememberedUser, rememberUser } from "@/lib/appwrite/session-cache";
import {
  APPWRITE_SESSION_COOKIE,
  appwriteCollections,
  requireAppwriteServerConfig,
} from "@/lib/appwrite/config";

function createClient(): Client {
  const config = requireAppwriteServerConfig();
  return new Client().setEndpoint(config.endpoint).setProject(config.projectId);
}

export function getAdminClient(): Client {
  const config = requireAppwriteServerConfig();
  return createClient().setKey(config.apiKey);
}

export function getAdminServices(): {
  account: Account;
  databases: Databases;
  users: Users;
} {
  const client = getAdminClient();
  return {
    account: new Account(client),
    databases: new Databases(client),
    users: new Users(client),
  };
}

/** No key and no session: for public endpoints whose emailed secret is the credential. */
export function getGuestServices(): { account: Account } {
  return { account: new Account(createClient()) };
}

export function getSessionServices(sessionSecret: string): { account: Account } {
  const client = createClient().setSession(sessionSecret);
  return { account: new Account(client) };
}

/** The .fit app's bearer secret (lib/app-session.ts) wins over any cookie; the website uses its cookie. */
export async function getSessionSecret(): Promise<string | null> {
  const bearer = bearerSessionSecret((await headers()).get("authorization"));
  if (bearer) return bearer;
  const cookieStore = await cookies();
  return cookieStore.get(APPWRITE_SESSION_COOKIE)?.value ?? null;
}

function isMissingSessionError(error: unknown): boolean {
  return error instanceof AppwriteException && (error.code === 401 || error.code === 404);
}

/**
 * Per request: the navbar and the page both ask, but the session is read from Appwrite once. Across requests a
 * verified session is remembered for a minute (lib/appwrite/session-cache.ts), so most signed-in requests skip it.
 */
export const getCurrentAppwriteUser = cache(async () => {
  const sessionSecret = await getSessionSecret();
  if (!sessionSecret) return null;
  type User = Awaited<ReturnType<Account["get"]>>;
  const remembered = rememberedUser<User>(sessionSecret);
  if (remembered) return remembered;

  try {
    const { account } = getSessionServices(sessionSecret);
    const user = await account.get();
    if (!user.$id.startsWith("guest.")) rememberUser(sessionSecret, user);
    // Guest-pass spots are held under "guest.<hash>" IDs; an account made with such an ID could act on a guest's
    // seat, so it is never treated as signed in.
    return user.$id.startsWith("guest.") ? null : user;
  } catch (error) {
    if (isMissingSessionError(error)) return null;
    throw error;
  }
});

export function getAppwriteDatabaseConfig() {
  const config = requireAppwriteServerConfig();
  return {
    databaseId: config.databaseId,
    collections: appwriteCollections,
  };
}
