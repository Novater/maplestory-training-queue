import type { Profile } from '@tq/protocol';

export interface Env {
  DB: D1Database;
  QUEUE: DurableObjectNamespace;
  LOBBY: DurableObjectNamespace;
  INBOX: DurableObjectNamespace;
  ASSETS?: Fetcher;
  WORLD: string;
  APP_URL: string;
  SESSION_SECRET: string;
  DEV_LOGIN?: string;
  /** Tests only: how long a "minute" is for rooms' away timers (e.g. 1000 to run them fast). */
  ROOM_MINUTE_MS?: string;
  /** Tests only: how long without readings before a session ends by itself (ms). */
  EXP_IDLE_MS?: string;
  /** Tests only: how long an EXP "minute" is (ms), so tests don't wait real minutes. */
  EXP_MINUTE_MS?: string;
  /** '1' lets players open training queues. Off for now (coming soon): only rooms can be opened. */
  QUEUES?: string;
  /** A code you choose that makes its first user an admin, while there is no admin yet. */
  ADMIN_INVITE_CODE?: string;
  /** Where players download the desktop overlay installer, e.g. a GitHub release. */
  OVERLAY_DOWNLOAD_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  /** The Discord bot (same Discord application as the sign-in). */
  DISCORD_BOT_TOKEN?: string;
  DISCORD_PUBLIC_KEY?: string;
  /** Only for local tests: a stand-in for Discord's API. */
  DISCORD_API?: string;
  /** Tests only: how soon private bot replies are deleted (ms). */
  DISCORD_TIDY_MS?: string;
}

export interface UserRow {
  id: string;
  role: 'member' | 'admin';
  world: string;
  ign: string | null;
  guild: string | null;
  session_gen: number;
}

/** Who is on a socket; set by the Worker, trusted by the objects. */
export interface Viewer {
  userId: string;
  admin: boolean;
  profile: Profile | null;
}

export const profileOf = (u: UserRow): Profile | null =>
  u.ign ? { userId: u.id, ign: u.ign, guild: u.guild } : null;

export const json = (data: unknown, status = 200, headers: HeadersInit = {}) => {
  const h = new Headers(headers); // may hold several set-cookie lines
  h.set('content-type', 'application/json');
  return new Response(JSON.stringify(data), { status, headers: h });
};

export const errorJson = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  json({ error, ...extra }, status);

export function randomId(len = 12): string {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = crypto.getRandomValues(new Uint8Array(len));
  let s = '';
  for (const x of b) s += a[x % a.length];
  return s;
}
