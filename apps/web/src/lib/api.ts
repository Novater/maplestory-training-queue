import type {MapPreset, Profile} from '@tq/protocol';
import {apiBase, getToken, isTauri} from './platform';

export interface MeInfo {
  /** The Discord bot is set up (fill pings also go to the Discord channel). */
  discordBot?: boolean;
  userId: string;
  admin: boolean;
  world: string;
  profile: Profile | null;
  currentQueueId: string | null;
  subscriptions: string[];
  linked: string[];
  providers: {
    code?: boolean;
    quick?: boolean;
    google: boolean;
    discord: boolean;
    dev: boolean;
    queues?: boolean;
  };
  overlayDownloadUrl: string | null;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export async function api<T>(
  path: string,
  init: RequestInit & {json?: unknown} = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) headers.set('content-type', 'application/json');
  const token = await getToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const response = await fetch(`${apiBase()}${path}`, {
    ...init,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    headers,
    credentials: isTauri ? 'omit' : 'same-origin',
  });
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & Record<string, unknown>;
  if (!response.ok)
    throw new ApiError(response.status, data.error ?? 'error', data);
  return data as T;
}

export const getMe = () => api<MeInfo>('/api/me');
export const getMaps = () => api<MapPreset[]>('/api/maps');
export const getProviders = () => api<MeInfo['providers']>('/auth/providers');

/** A character (account) remembered on this browser. */
export interface Account {
  userId: string;
  ign: string | null;
  guild: string | null;
}
export const getAccounts = () =>
  api<{current: string | null; accounts: Account[]}>('/auth/accounts');
export const switchAccount = (userId: string) =>
  api<{ok: true}>('/auth/switch', {method: 'POST', json: {userId}});

/** Sign in with a personal key, or join with an invite code. */
export const codeSignIn = (code: string, client: 'web' | 'overlay') =>
  api<{ok: true; token?: string; newKey: string | null}>('/auth/code', {
    method: 'POST',
    json: {code, client},
  });

/** The no-code start: just an IGN (and guild). claim = "that IGN is me". */
export const quickStart = (
  ign: string,
  guild: string,
  claim: boolean,
  client: 'web' | 'overlay',
) =>
  api<{ok: true; token?: string}>('/auth/quick', {
    method: 'POST',
    json: {ign, guild, claim, client},
  });

/** Sign up with the shared group link (each person gets their own key). */
export const groupJoin = (token: string, client: 'web' | 'overlay') =>
  api<{ok: true; token?: string; newKey: string}>('/auth/join', {
    method: 'POST',
    json: {token, client},
  });

/** Socket URL for a path, with a one-minute ticket when there is no cookie (overlay). */
export async function socketUrl(path: string): Promise<string> {
  const base = apiBase() || location.origin;
  const socketBase = base.replace(/^http/, 'ws');
  if (!isTauri) return `${socketBase}${path}`;
  const {ticket} = await api<{ticket: string}>('/api/ticket', {method: 'POST'});
  return `${socketBase}${path}${path.includes('?') ? '&' : '?'}ticket=${encodeURIComponent(ticket)}`;
}

/** Sign-in link for the web (the overlay uses platform.overlaySignIn). */
export function signInUrl(
  provider: 'google' | 'discord',
  invite: string,
  returnTo?: '/overlay',
) {
  const q = new URLSearchParams();
  if (invite) q.set('invite', invite);
  if (returnTo) q.set('ret', returnTo);
  return `/auth/${provider}/start?${q}`;
}

export const ERRORS: Record<string, string> = {
  queues_gone: 'Queues are gone. Start a room to train together.',
  bot_not_ready:
    'The Discord bot isn’t set up yet: add its secrets in Cloudflare first.',
  no_channel: 'Save a channel ID first.',
  discord_error:
    'Discord didn’t accept that. Check the bot token, that the bot is in your server, and that it can post in the channel.',
  invite_required:
    'That account hasn’t joined yet. Enter your invite code first.',
  bad_invite: 'That invite code isn’t valid or has been used up.',
  sign_in_expired: 'Sign-in took too long. Try again.',
  sign_in_cancelled: 'Sign-in was cancelled.',
  sign_in_failed: 'Sign-in didn’t work. Try again.',
  ign_taken: 'That IGN is already on another account.',
  ign_discord: 'That IGN signs in with Discord. Use Sign in with Discord.',
  signup_closed:
    'Sign-up is closed right now. Ask an admin for an invite code.',
  ign_protected: 'That IGN belongs to an admin account. Ask an admin.',
  ign_in_queue:
    'That IGN is in a queue right now on another account. Try again once it leaves the queue, or ask the leader.',
  not_in_server:
    'Your Discord account isn’t in our Discord server. Join the server first, or use an invite code.',
  bad_ign: 'IGN must be 2–12 letters or digits.',
  already_leading: 'You already lead an open queue.',
  in_another_queue: 'Leave your current queue before opening a new one.',
  no_profile: 'Set up your profile first.',
  signed_out: 'You’re signed out.',
  bad_code: 'That code doesn’t work. Check it and try again.',
  too_many_attempts: 'Too many wrong codes. Wait 15 minutes and try again.',
  no_player: 'No player with that IGN.',
  bad_link: 'This group link was turned off. Ask an admin for the new one.',
  own_role: 'You can’t change your own admin role. Ask another admin.',
};
