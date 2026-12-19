// Sign-in with Google (openid) or Discord (identify), invite redemption and sessions.
// Sessions are HMAC-signed tokens: an HTTP-only cookie on the web, a bearer token in the overlay.

import { makeInviteCode, normalizeInvite } from '@tq/protocol';
import { type Env, type UserRow, errorJson, json, randomId } from './env';

const SESSION_DAYS = 30;
const enc = new TextEncoder();

// ---------- signed tokens ----------

const b64u = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function hmacKey(secret: string) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function sign(env: Env, payload: Record<string, unknown>): Promise<string> {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16) throw new Error('SESSION_SECRET must be set (16+ chars)');
  const body = b64u(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env.SESSION_SECRET), enc.encode(body));
  return `${body}.${b64u(sig)}`;
}

export async function verify<T extends { exp: number; k: string }>(env: Env, token: string, kind: string): Promise<T | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env.SESSION_SECRET), unb64u(sig), enc.encode(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(unb64u(body))) as T;
    if (p.k !== kind || typeof p.exp !== 'number' || p.exp < Date.now()) return null;
    return p;
  } catch {
    return null;
  }
}

// ---------- sessions ----------

function cookie(req: Request, name: string): string | null {
  const c = req.headers.get('cookie');
  if (!c) return null;
  for (const part of c.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

const secureFlag = (env: Env) => (env.APP_URL.startsWith('https://') ? '; Secure' : '');

export async function sessionToken(env: Env, u: Pick<UserRow, 'id' | 'session_gen'>) {
  return sign(env, { k: 'session', u: u.id, g: u.session_gen, exp: Date.now() + SESSION_DAYS * 86_400_000 });
}

/** The signed-in user, from the session cookie, a bearer token, or a socket ticket. */
export async function currentUser(env: Env, req: Request, opts: { allowTicket?: boolean } = {}): Promise<UserRow | null> {
  let uid: string | null = null;
  let gen: number | null = null;
  const url = new URL(req.url);
  const ticket = opts.allowTicket ? url.searchParams.get('ticket') : null;
  if (ticket) {
    const t = await verify<{ k: string; exp: number; u: string; g: number }>(env, ticket, 'ticket');
    if (t) { uid = t.u; gen = t.g; }
  }
  if (!uid) {
    const auth = req.headers.get('authorization');
    const raw = auth?.startsWith('Bearer ') ? auth.slice(7) : cookie(req, 'sid');
    if (raw) {
      const t = await verify<{ k: string; exp: number; u: string; g: number }>(env, raw, 'session');
      if (t) { uid = t.u; gen = t.g; }
    }
  }
  if (!uid) return null;
  const u = await env.DB.prepare('SELECT id, role, world, ign, guild, session_gen FROM users WHERE id = ?').bind(uid).first<UserRow>();
  if (!u || u.session_gen !== gen) return null;
  return u;
}

// ---------- OAuth ----------

type Provider = 'google' | 'discord';
interface OAuthState { k: 'oauth'; exp: number; p: Provider | 'dev'; n: string; invite: string | null; client: 'web' | 'overlay'; port: number | null; link: string | null }

export function providers(env: Env) {
  return {
    code: true,
    google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    discord: !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET),
    dev: env.DEV_LOGIN === '1',
  };
}

const redirectUri = (env: Env, p: Provider) => `${env.APP_URL}/auth/${p}/callback`;

/** The ADMIN_INVITE_CODE secret works as an admin invite until the first admin exists. */
export async function bootstrapAdminCode(env: Env, code: string): Promise<boolean> {
  const boot = env.ADMIN_INVITE_CODE ? normalizeInvite(env.ADMIN_INVITE_CODE) : null;
  if (!boot || boot !== code) return false;
  const admin = await env.DB.prepare("SELECT 1 AS x FROM users WHERE role = 'admin' LIMIT 1").first();
  return !admin;
}

export async function inviteUsable(env: Env, code: string) {
  if (await bootstrapAdminCode(env, code)) return true;
  return !!(await env.DB.prepare('SELECT code FROM invites WHERE code = ? AND uses_left > 0 AND expires_at > ?').bind(code, Date.now()).first());
}

function readStartParams(url: URL) {
  const invite = url.searchParams.get('invite');
  const client = url.searchParams.get('client') === 'overlay' ? 'overlay' : 'web';
  const portRaw = Number(url.searchParams.get('port'));
  const port = client === 'overlay' && Number.isInteger(portRaw) && portRaw > 1023 && portRaw < 65536 ? portRaw : null;
  return { invite: invite ? normalizeInvite(invite) : null, rawInvite: invite, client: client as 'web' | 'overlay', port };
}

/** GET /auth/:provider/start — check the invite early, then send the player to the provider. */
export async function startOAuth(env: Env, req: Request, p: Provider): Promise<Response> {
  if (!providers(env)[p]) return errorJson(404, 'provider_not_configured');
  const url = new URL(req.url);
  const { invite, rawInvite, client, port } = readStartParams(url);
  if (rawInvite && !invite) return backToApp(env, client, port, { error: 'bad_invite' });
  if (invite && !(await inviteUsable(env, invite))) return backToApp(env, client, port, { error: 'bad_invite' });
  const me = url.searchParams.get('link') ? await currentUser(env, req) : null;
  const n = randomId(16);
  const state = await sign(env, { k: 'oauth', exp: Date.now() + 600_000, p, n, invite, client, port, link: me?.id ?? null } satisfies OAuthState);
  const target =
    p === 'google'
      ? `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(env, p), response_type: 'code', scope: 'openid', state, prompt: 'select_account' })}`
      : `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID!, redirect_uri: redirectUri(env, p), response_type: 'code', scope: 'identify', state, prompt: 'none' })}`;
  return new Response(null, {
    status: 302,
    headers: { location: target, 'set-cookie': `oauth_n=${n}; HttpOnly; Path=/auth; Max-Age=600; SameSite=Lax${secureFlag(env)}` },
  });
}

/** GET /auth/:provider/callback — exchange the code for a stable account id. */
export async function finishOAuth(env: Env, req: Request, p: Provider): Promise<Response> {
  const url = new URL(req.url);
  const st = await verify<OAuthState>(env, url.searchParams.get('state') ?? '', 'oauth');
  if (!st || st.p !== p || cookie(req, 'oauth_n') !== st.n) return backToApp(env, 'web', null, { error: 'sign_in_expired' });
  const code = url.searchParams.get('code');
  if (!code) return backToApp(env, st.client, st.port, { error: 'sign_in_cancelled' });
  let accountId: string | null = null;
  try {
    accountId = p === 'google' ? await googleSub(env, code) : await discordId(env, code);
  } catch (e) {
    console.error('oauth exchange failed', e);
  }
  if (!accountId) return backToApp(env, st.client, st.port, { error: 'sign_in_failed' });
  return completeSignIn(env, p, accountId, st);
}

async function googleSub(env: Env, code: string): Promise<string | null> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri(env, 'google'), grant_type: 'authorization_code' }),
  });
  if (!r.ok) return null;
  const { id_token } = (await r.json()) as { id_token?: string };
  if (!id_token) return null;
  // The token came straight from Google over TLS, so its claims can be read without a signature check.
  const claims = JSON.parse(new TextDecoder().decode(unb64u(id_token.split('.')[1]))) as { sub?: string; aud?: string; iss?: string };
  if (claims.aud !== env.GOOGLE_CLIENT_ID || !['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss ?? '')) return null;
  return claims.sub ?? null;
}

async function discordId(env: Env, code: string): Promise<string | null> {
  const r = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: env.DISCORD_CLIENT_ID!, client_secret: env.DISCORD_CLIENT_SECRET!, redirect_uri: redirectUri(env, 'discord'), grant_type: 'authorization_code' }),
  });
  if (!r.ok) return null;
  const { access_token } = (await r.json()) as { access_token?: string };
  if (!access_token) return null;
  const me = await fetch('https://discord.com/api/users/@me', { headers: { authorization: `Bearer ${access_token}` } });
  if (!me.ok) return null;
  return ((await me.json()) as { id?: string }).id ?? null;
}

/** GET /auth/dev — local testing only: sign in as a named test account. */
export async function devSignIn(env: Env, req: Request): Promise<Response> {
  if (!providers(env).dev) return errorJson(404, 'not_found');
  const url = new URL(req.url);
  const name = (url.searchParams.get('name') ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20);
  if (!name) return errorJson(400, 'name_required');
  const { invite, rawInvite, client, port } = readStartParams(url);
  if (rawInvite && !invite) return backToApp(env, client, port, { error: 'bad_invite' });
  return completeSignIn(env, 'dev', name, { k: 'oauth', exp: 0, p: 'dev', n: '', invite, client, port, link: null });
}

async function completeSignIn(env: Env, provider: string, accountId: string, st: OAuthState): Promise<Response> {
  const now = Date.now();
  const linked = await env.DB.prepare('SELECT user_id FROM accounts WHERE provider = ? AND provider_id = ?').bind(provider, accountId).first<{ user_id: string }>();
  let userId = linked?.user_id ?? null;

  if (!userId && st.link) {
    // Linking a second provider to a signed-in player.
    await env.DB.prepare('INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES (?, ?, ?, ?)').bind(provider, accountId, st.link, now).run();
    userId = st.link;
  }

  if (!userId) {
    if (!st.invite) return backToApp(env, st.client, st.port, { error: 'invite_required' });
    // Spend one use of the invite; fails if someone used the last one meanwhile.
    const used = (await bootstrapAdminCode(env, st.invite))
      ? { grants_admin: 1 }
      : await env.DB.prepare('UPDATE invites SET uses_left = uses_left - 1 WHERE code = ? AND uses_left > 0 AND expires_at > ? RETURNING grants_admin')
          .bind(st.invite, now).first<{ grants_admin: number }>();
    if (!used) return backToApp(env, st.client, st.port, { error: 'bad_invite' });
    userId = randomId(14);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users (id, role, world, created_at) VALUES (?, ?, ?, ?)').bind(userId, used.grants_admin ? 'admin' : 'member', env.WORLD, now),
      env.DB.prepare('INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES (?, ?, ?, ?)').bind(provider, accountId, userId, now),
    ]);
  }

  const u = await env.DB.prepare('SELECT id, session_gen FROM users WHERE id = ?').bind(userId).first<{ id: string; session_gen: number }>();
  if (!u) return backToApp(env, st.client, st.port, { error: 'sign_in_failed' });
  const token = await sessionToken(env, u);

  if (st.client === 'overlay' && st.port) {
    // The overlay listens on a loopback port for the token; the browser hands it over.
    return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${st.port}/done?token=${encodeURIComponent(token)}` } });
  }
  return new Response(null, {
    status: 302,
    headers: [
      ['location', `${env.APP_URL}/`],
      ['set-cookie', `sid=${token}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS * 86400}; SameSite=Lax${secureFlag(env)}`],
      ['set-cookie', `oauth_n=; Path=/auth; Max-Age=0`],
    ],
  });
}

function backToApp(env: Env, client: 'web' | 'overlay', port: number | null, q: Record<string, string>): Response {
  const qs = new URLSearchParams(q).toString();
  const location = client === 'overlay' && port ? `http://127.0.0.1:${port}/done?${qs}` : `${env.APP_URL}/?${qs}`;
  return new Response(null, { status: 302, headers: { location } });
}

export function signOutResponse(env: Env): Response {
  return json({ ok: true }, 200, { 'set-cookie': `sid=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secureFlag(env)}` });
}

/** A one-minute ticket for opening a WebSocket (the overlay can't send headers on a socket). */
export async function wsTicket(env: Env, u: UserRow) {
  return sign(env, { k: 'ticket', u: u.id, g: u.session_gen, exp: Date.now() + 60_000 });
}

// ---------- code-only sign-in ----------

/** Wrong codes allowed per network address in 15 minutes. */
const ATTEMPTS = 20;
const WINDOW_MS = 15 * 60_000;

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A new personal key that is neither an invite nor someone else's key. */
async function freshKey(env: Env): Promise<string> {
  for (;;) {
    const k = makeInviteCode((n) => crypto.getRandomValues(new Uint8Array(n)));
    const taken = await env.DB.batch([
      env.DB.prepare('SELECT 1 AS x FROM invites WHERE code = ?').bind(k),
      env.DB.prepare("SELECT 1 AS x FROM accounts WHERE provider = 'key' AND provider_id = ?").bind(await sha256(k)),
    ]);
    if (!taken.some((r) => r.results.length)) return k;
  }
}

/** Replaces a player's sign-in key; returns the new key (shown once). */
export async function issueKey(env: Env, userId: string): Promise<string> {
  const key = await freshKey(env);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM accounts WHERE provider = 'key' AND user_id = ?").bind(userId),
    env.DB.prepare("INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES ('key', ?, ?, ?)").bind(await sha256(key), userId, Date.now()),
  ]);
  return key;
}

/**
 * POST /auth/code { code, client } — sign in with a personal key, or join with an invite.
 * A one-use invite becomes the player's key; a shared invite gets them a new key to save.
 * The web gets a session cookie; the overlay app gets the token in the response.
 */
export async function codeSignIn(env: Env, req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { code?: string; client?: string } | null;
  const code = normalizeInvite(String(body?.code ?? ''));
  const overlay = body?.client === 'overlay';
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  const now = Date.now();

  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_attempts WHERE ip = ? AND at > ?').bind(ip, now - WINDOW_MS).first<{ n: number }>();
  if ((recent?.n ?? 0) >= ATTEMPTS) return errorJson(429, 'too_many_attempts');
  const wrong = async () => {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO auth_attempts (ip, at) VALUES (?, ?)').bind(ip, now),
      env.DB.prepare('DELETE FROM auth_attempts WHERE at < ?').bind(now - WINDOW_MS),
    ]);
    return errorJson(401, 'bad_code');
  };
  if (!code) return wrong();

  const hash = await sha256(code);
  let userId = (await env.DB.prepare("SELECT user_id FROM accounts WHERE provider = 'key' AND provider_id = ?").bind(hash).first<{ user_id: string }>())?.user_id ?? null;
  let newKey: string | null = null;

  if (!userId) {
    // Not a key: try it as an invite.
    const boot = await bootstrapAdminCode(env, code);
    const inv = boot
      ? { grants_admin: 1, uses_left: 0 }
      : await env.DB.prepare('UPDATE invites SET uses_left = uses_left - 1 WHERE code = ? AND uses_left > 0 AND expires_at > ? RETURNING grants_admin, uses_left')
          .bind(code, now).first<{ grants_admin: number; uses_left: number }>();
    if (!inv) return wrong();
    userId = randomId(14);
    // The last (or only) use of a code makes it this player's key; a code others will
    // still use can't be anyone's key, so they get a fresh one instead.
    const keyIsCode = inv.uses_left === 0;
    const key = keyIsCode ? code : await freshKey(env);
    if (!keyIsCode) newKey = key;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users (id, role, world, created_at) VALUES (?, ?, ?, ?)').bind(userId, inv.grants_admin ? 'admin' : 'member', env.WORLD, now),
      env.DB.prepare("INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES ('key', ?, ?, ?)").bind(await sha256(key), userId, now),
    ]);
  }

  const u = await env.DB.prepare('SELECT id, session_gen FROM users WHERE id = ?').bind(userId).first<{ id: string; session_gen: number }>();
  if (!u) return errorJson(500, 'sign_in_failed');
  const token = await sessionToken(env, u);
  if (overlay) return json({ ok: true, token, newKey });
  return json({ ok: true, newKey }, 200, {
    'set-cookie': `sid=${token}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS * 86400}; SameSite=Lax${secureFlag(env)}`,
  });
}

/**
 * Sign up with the shared group link: anyone with it gets a new account and their own key.
 * Every use counts toward the per-address limit, so the link can't be used to mass-create accounts.
 */
export async function groupJoin(env: Env, req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { token?: string; client?: string } | null;
  const token = String(body?.token ?? '').replace(/[^a-z0-9]/g, '').slice(0, 40);
  const overlay = body?.client === 'overlay';
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  const now = Date.now();
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_attempts WHERE ip = ? AND at > ?').bind(ip, now - WINDOW_MS).first<{ n: number }>();
  if ((recent?.n ?? 0) >= ATTEMPTS) return errorJson(429, 'too_many_attempts');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO auth_attempts (ip, at) VALUES (?, ?)').bind(ip, now),
    env.DB.prepare('DELETE FROM auth_attempts WHERE at < ?').bind(now - WINDOW_MS),
  ]);
  const link = token
    ? await env.DB.prepare('UPDATE group_links SET uses = uses + 1 WHERE token = ? AND revoked_at IS NULL RETURNING world').bind(token).first<{ world: string }>()
    : null;
  if (!link) return errorJson(404, 'bad_link');
  const userId = randomId(14);
  const key = await freshKey(env);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, role, world, created_at) VALUES (?, ?, ?, ?)').bind(userId, 'member', link.world, now),
    env.DB.prepare("INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES ('key', ?, ?, ?)").bind(await sha256(key), userId, now),
  ]);
  const t = await sessionToken(env, { id: userId, session_gen: 0 });
  if (overlay) return json({ ok: true, token: t, newKey: key });
  return json({ ok: true, newKey: key }, 200, {
    'set-cookie': `sid=${t}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS * 86400}; SameSite=Lax${secureFlag(env)}`,
  });
}
