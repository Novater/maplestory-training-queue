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
  /** A code you choose that makes its first user an admin, while there is no admin yet. */
  ADMIN_INVITE_CODE?: string;
  /** Where players download the desktop overlay installer, e.g. a GitHub release. */
  OVERLAY_DOWNLOAD_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
}

export interface UserRow {
  id: string;
  role: 'member' | 'admin';
  world: string;
  ign: string | null;
  job: string | null;
  level: number | null;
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
  u.ign && u.job && u.level != null ? { userId: u.id, ign: u.ign, job: u.job, level: u.level, guild: u.guild } : null;

export const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

export const errorJson = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  json({ error, ...extra }, status);

export function randomId(len = 12): string {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  const b = crypto.getRandomValues(new Uint8Array(len));
  let s = '';
  for (const x of b) s += a[x % a.length];
  return s;
}
