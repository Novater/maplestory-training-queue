// Sign-in with Google (openid) or Discord (identify), invite redemption and sessions.
// Sessions are HMAC-signed tokens: an HTTP-only cookie on the web, a bearer token in the overlay.

import {discord} from './discord';
import {IGN_RE, LIMITS, makeInviteCode, normalizeInvite} from '@tq/protocol';

const clean = (t: unknown, max: number) =>
  String(t ?? '')
    // eslint-disable-next-line no-control-regex -- strips control characters from user text on purpose.
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
import {type Env, type UserRow, errorJson, json, randomId} from './env';

const SESSION_DAYS = 30;
const encoder = new TextEncoder();

// ---------- signed tokens ----------

const b64u = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const unb64u = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c =>
    c.charCodeAt(0),
  );

async function hmacKey(secret: string) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign', 'verify'],
  );
}

async function sign(
  env: Env,
  payload: Record<string, unknown>,
): Promise<string> {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 16)
    throw new Error('SESSION_SECRET must be set (16+ chars)');
  const body = b64u(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(env.SESSION_SECRET),
    encoder.encode(body),
  );
  return `${body}.${b64u(signature)}`;
}

async function verify<T extends {exp: number; k: string}>(
  env: Env,
  token: string,
  kind: string,
): Promise<T | null> {
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  try {
    const ok = await crypto.subtle.verify(
      'HMAC',
      await hmacKey(env.SESSION_SECRET),
      unb64u(signature),
      encoder.encode(body),
    );
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(unb64u(body))) as T;
    if (p.k !== kind || typeof p.exp !== 'number' || p.exp < Date.now())
      return null;
    return p;
  } catch {
    return null;
  }
}

// ---------- sessions ----------

function cookie(request: Request, name: string): string | null {
  const c = request.headers.get('cookie');
  if (!c) return null;
  for (const part of c.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

const secureFlag = (env: Env) =>
  env.APP_URL.startsWith('https://') ? '; Secure' : '';

// ---------- accounts remembered on this browser ----------
// Someone may have more than one character (account). Every account that signs in here is
// remembered in a signed, HTTP-only cookie, so the app can ask which one to use.

type AccountList = Array<[string, number]>; // [userId, session generation]
const MAX_ACCOUNTS = 8;
const ACCOUNT_COOKIE_DAYS = 365;

async function readAccounts(env: Env, request: Request): Promise<AccountList> {
  const raw = cookie(request, 'accts');
  if (!raw) return [];
  const token = await verify<{k: string; exp: number; l: AccountList}>(
    env,
    raw,
    'accts',
  );
  return Array.isArray(token?.l)
    ? token!.l.filter(
        x =>
          Array.isArray(x) &&
          typeof x[0] === 'string' &&
          typeof x[1] === 'number',
      )
    : [];
}
async function accountsCookie(env: Env, list: AccountList): Promise<string> {
  const v = await sign(env, {
    k: 'accts',
    l: list.slice(0, MAX_ACCOUNTS),
    exp: Date.now() + ACCOUNT_COOKIE_DAYS * 86_400_000,
  });
  return `accts=${v}; HttpOnly; Path=/; Max-Age=${ACCOUNT_COOKIE_DAYS * 86400}; SameSite=Lax${secureFlag(env)}`;
}

/** The cookies for being signed in as this user on the web: the session, plus this account remembered. */
export async function signedInCookies(
  env: Env,
  request: Request,
  user: Pick<UserRow, 'id' | 'session_gen'>,
  also: Array<Pick<UserRow, 'id' | 'session_gen'>> = [],
): Promise<Array<[string, string]>> {
  const mine = new Set([user.id, ...also.map(x => x.id)]);
  const list = (await readAccounts(env, request)).filter(
    ([id]) => !mine.has(id),
  );
  list.unshift(
    [user.id, user.session_gen],
    ...also.map(x => [x.id, x.session_gen] as [string, number]),
  );
  return [
    [
      'set-cookie',
      `sid=${await sessionToken(env, user)}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS * 86400}; SameSite=Lax${secureFlag(env)}`,
    ],
    ['set-cookie', await accountsCookie(env, list)],
  ];
}

/** GET /auth/accounts: the characters remembered on this browser, and which one is signed in. */
export async function listAccounts(
  env: Env,
  request: Request,
): Promise<Response> {
  const list = await readAccounts(env, request);
  const current = await currentUser(env, request);
  if (!list.length) return json({current: current?.id ?? null, accounts: []});
  const ids = list.map(([id]) => id);
  const rows = await env.DB.prepare(
    `SELECT id, ign, guild, session_gen FROM users WHERE id IN (${ids.map(() => '?').join(',')})`,
  )
    .bind(...ids)
    .all<{
      id: string;
      ign: string | null;
      guild: string | null;
      session_gen: number;
    }>();
  const byId = new Map(rows.results.map(r => [r.id, r]));
  const accounts = list
    .map(([id, g]) => {
      const r = byId.get(id);
      return r && r.session_gen === g
        ? {userId: id, ign: r.ign, guild: r.guild}
        : null;
    })
    .filter(Boolean);
  return json({current: current?.id ?? null, accounts});
}

/** POST /auth/switch { userId }: sign in as another character remembered on this browser. */
export async function switchAccount(
  env: Env,
  request: Request,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    userId?: string;
  } | null;
  const userId = String(body?.userId ?? '');
  const hit = (await readAccounts(env, request)).find(([id]) => id === userId);
  if (!hit) return errorJson(403, 'not_on_this_device');
  const u = await env.DB.prepare(
    'SELECT id, session_gen FROM users WHERE id = ?',
  )
    .bind(userId)
    .first<{id: string; session_gen: number}>();
  if (!u || u.session_gen !== hit[1])
    return errorJson(403, 'not_on_this_device');
  return json({ok: true}, 200, await signedInCookies(env, request, u));
}

export async function sessionToken(
  env: Env,
  u: Pick<UserRow, 'id' | 'session_gen'>,
) {
  return sign(env, {
    k: 'session',
    u: u.id,
    g: u.session_gen,
    exp: Date.now() + SESSION_DAYS * 86_400_000,
  });
}

/** The signed-in user, from the session cookie, a bearer token, or a socket ticket. */
export async function currentUser(
  env: Env,
  request: Request,
  options: {allowTicket?: boolean} = {},
): Promise<UserRow | null> {
  let userId: string | null = null;
  let generation: number | null = null;
  const url = new URL(request.url);
  const ticket = options.allowTicket ? url.searchParams.get('ticket') : null;
  if (ticket) {
    const t = await verify<{k: string; exp: number; u: string; g: number}>(
      env,
      ticket,
      'ticket',
    );
    if (t) {
      userId = t.u;
      generation = t.g;
    }
  }
  if (!userId) {
    const auth = request.headers.get('authorization');
    const raw = auth?.startsWith('Bearer ')
      ? auth.slice(7)
      : cookie(request, 'sid');
    if (raw) {
      const t = await verify<{k: string; exp: number; u: string; g: number}>(
        env,
        raw,
        'session',
      );
      if (t) {
        userId = t.u;
        generation = t.g;
      }
    }
  }
  if (!userId) return null;
  const u = await env.DB.prepare(
    'SELECT id, role, world, ign, guild, session_gen FROM users WHERE id = ?',
  )
    .bind(userId)
    .first<UserRow>();
  if (!u || u.session_gen !== generation) return null;
  return u;
}

// ---------- OAuth ----------

type Provider = 'google' | 'discord';
interface OAuthState {
  k: 'oauth';
  exp: number;
  p: Provider | 'dev';
  n: string;
  invite: string | null;
  client: 'web' | 'overlay';
  port: number | null;
  link: string | null;
  ret?: string;
}

/** Where a web sign-in may land afterwards. */
const RETURNS = ['/', '/overlay'];

export function providers(env: Env) {
  return {
    code: true,
    google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    discord: !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET),
    dev: env.DEV_LOGIN === '1',
  };
}

const redirectUri = (env: Env, p: Provider) =>
  `${env.APP_URL}/auth/${p}/callback`;

/** The ADMIN_INVITE_CODE secret works as an admin invite until the first admin exists. */
async function bootstrapAdminCode(env: Env, code: string): Promise<boolean> {
  const boot = env.ADMIN_INVITE_CODE
    ? normalizeInvite(env.ADMIN_INVITE_CODE)
    : null;
  if (!boot || boot !== code) return false;
  const admin = await env.DB.prepare(
    "SELECT 1 AS x FROM users WHERE role = 'admin' LIMIT 1",
  ).first();
  return !admin;
}

export async function inviteUsable(env: Env, code: string) {
  if (await bootstrapAdminCode(env, code)) return true;
  return !!(await env.DB.prepare(
    'SELECT code FROM invites WHERE code = ? AND uses_left > 0 AND expires_at > ?',
  )
    .bind(code, Date.now())
    .first());
}

function readStartParams(url: URL) {
  const invite = url.searchParams.get('invite');
  const client =
    url.searchParams.get('client') === 'overlay' ? 'overlay' : 'web';
  const portRaw = Number(url.searchParams.get('port'));
  const port =
    client === 'overlay' &&
    Number.isInteger(portRaw) &&
    portRaw > 1023 &&
    portRaw < 65536
      ? portRaw
      : null;
  const r = url.searchParams.get('ret') ?? '/';
  return {
    invite: invite ? normalizeInvite(invite) : null,
    rawInvite: invite,
    client: client as 'web' | 'overlay',
    port,
    ret: RETURNS.includes(r) ? r : '/',
  };
}

/** GET /auth/:provider/start — check the invite early, then send the player to the provider. */
export async function startOAuth(
  env: Env,
  request: Request,
  provider: Provider,
): Promise<Response> {
  if (!providers(env)[provider])
    return errorJson(404, 'provider_not_configured');
  const url = new URL(request.url);
  const {invite, rawInvite, client, port, ret} = readStartParams(url);
  if (rawInvite && !invite)
    return backToApp(env, client, port, {error: 'bad_invite'});
  if (invite && !(await inviteUsable(env, invite)))
    return backToApp(env, client, port, {error: 'bad_invite'});
  const linkingUser = url.searchParams.get('link')
    ? await currentUser(env, request)
    : null;
  const nonce = randomId(16);
  const state = await sign(env, {
    k: 'oauth',
    exp: Date.now() + 600_000,
    p: provider,
    n: nonce,
    invite,
    client,
    port,
    link: linkingUser?.id ?? null,
    ret,
  } satisfies OAuthState);
  const target =
    provider === 'google'
      ? `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(env, provider), response_type: 'code', scope: 'openid', state, prompt: 'select_account'})}`
      : `https://discord.com/oauth2/authorize?${new URLSearchParams({client_id: env.DISCORD_CLIENT_ID!, redirect_uri: redirectUri(env, provider), response_type: 'code', scope: 'identify guilds', state, prompt: 'none'})}`;
  return new Response(null, {
    status: 302,
    headers: {
      location: target,
      'set-cookie': `oauth_n=${nonce}; HttpOnly; Path=/auth; Max-Age=600; SameSite=Lax${secureFlag(env)}`,
    },
  });
}

/** GET /auth/:provider/callback — exchange the code for a stable account id. */
export async function finishOAuth(
  env: Env,
  request: Request,
  provider: Provider,
): Promise<Response> {
  const url = new URL(request.url);
  const state = await verify<OAuthState>(
    env,
    url.searchParams.get('state') ?? '',
    'oauth',
  );
  if (!state || state.p !== provider || cookie(request, 'oauth_n') !== state.n)
    return backToApp(env, 'web', null, {error: 'sign_in_expired'});
  const code = url.searchParams.get('code');
  if (!code)
    return backToApp(env, state.client, state.port, {
      error: 'sign_in_cancelled',
    });
  let accountId: string | null = null;
  let guilds: string[] = [];
  try {
    if (provider === 'google') accountId = await googleSubject(env, code);
    else
      ({id: accountId, guilds} = (await discordId(env, code)) ?? {
        id: null,
        guilds: [],
      });
  } catch (e) {
    console.error('oauth exchange failed', e);
  }
  if (!accountId)
    return backToApp(env, state.client, state.port, {error: 'sign_in_failed'});
  return completeSignIn(env, request, provider, accountId, state, guilds);
}

async function googleSubject(env: Env, code: string): Promise<string | null> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {'content-type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(env, 'google'),
      grant_type: 'authorization_code',
    }),
  });
  if (!response.ok) return null;
  const {id_token: idToken} = (await response.json()) as {id_token?: string};
  if (!idToken) return null;
  // The token came straight from Google over TLS, so its claims can be read without a signature check.
  const claims = JSON.parse(
    new TextDecoder().decode(unb64u(idToken.split('.')[1])),
  ) as {sub?: string; aud?: string; iss?: string};
  if (
    claims.aud !== env.GOOGLE_CLIENT_ID ||
    !['https://accounts.google.com', 'accounts.google.com'].includes(
      claims.iss ?? '',
    )
  )
    return null;
  return claims.sub ?? null;
}

async function discordId(
  env: Env,
  code: string,
): Promise<{id: string; guilds: string[]} | null> {
  const response = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: {'content-type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      code,
      client_id: env.DISCORD_CLIENT_ID!,
      client_secret: env.DISCORD_CLIENT_SECRET!,
      redirect_uri: redirectUri(env, 'discord'),
      grant_type: 'authorization_code',
    }),
  });
  if (!response.ok) return null;
  const {access_token: accessToken} = (await response.json()) as {
    access_token?: string;
  };
  if (!accessToken) return null;
  const auth = {authorization: `Bearer ${accessToken}`};
  const [meResponse, guildsResponse] = await Promise.all([
    fetch('https://discord.com/api/users/@me', {headers: auth}),
    fetch('https://discord.com/api/users/@me/guilds', {headers: auth}),
  ]);
  if (!meResponse.ok) return null;
  const id = ((await meResponse.json()) as {id?: string}).id;
  const guilds = guildsResponse.ok
    ? ((await guildsResponse.json()) as Array<{id: string}>).map(g => g.id)
    : [];
  return id ? {id, guilds} : null;
}

/** The Discord server the bot posts in (from the channel set on the admin page). Its members can sign up without an invite. */
async function communityGuild(env: Env): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT k, v FROM settings WHERE k IN ('discord_guild', 'discord_channel')",
  )
    .all<{k: string; v: string}>()
    .catch(() => ({results: [] as {k: string; v: string}[]}));
  const get = (k: string) => row.results.find(r => r.k === k)?.v || null;
  const channelId = get('discord_channel');
  if (!channelId) return null;
  const cached = get('discord_guild');
  if (cached && cached.startsWith(`${channelId}:`))
    return cached.slice(channelId.length + 1);
  const info = await discord<{guild_id?: string}>(
    env,
    'GET',
    `/channels/${channelId}`,
  );
  if (!info?.guild_id) return null;
  await env.DB.prepare(
    "INSERT INTO settings (k, v) VALUES ('discord_guild', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
  )
    .bind(`${channelId}:${info.guild_id}`)
    .run();
  return info.guild_id;
}

/** GET /auth/dev — local testing only: sign in as a named test account. */
export async function devSignIn(env: Env, request: Request): Promise<Response> {
  if (!providers(env).dev) return errorJson(404, 'not_found');
  const url = new URL(request.url);
  const name = (url.searchParams.get('name') ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 20);
  if (!name) return errorJson(400, 'name_required');
  const {invite, rawInvite, client, port} = readStartParams(url);
  if (rawInvite && !invite)
    return backToApp(env, client, port, {error: 'bad_invite'});
  return completeSignIn(env, request, 'dev', name, {
    k: 'oauth',
    exp: 0,
    p: 'dev',
    n: '',
    invite,
    client,
    port,
    link: null,
  });
}

async function completeSignIn(
  env: Env,
  request: Request,
  provider: string,
  accountId: string,
  state: OAuthState,
  guilds: string[] = [],
): Promise<Response> {
  const now = Date.now();
  const linked = await env.DB.prepare(
    'SELECT user_id FROM accounts WHERE provider = ? AND provider_id = ?',
  )
    .bind(provider, accountId)
    .first<{user_id: string}>();
  let userId = linked?.user_id ?? null;
  // Discord: all the characters linked to it. Signing in remembers every one (Switch character).
  const discordChars =
    provider === 'discord'
      ? (
          await env.DB.prepare(
            'SELECT user_id FROM discord_chars WHERE discord_id = ? ORDER BY created_at',
          )
            .bind(accountId)
            .all<{user_id: string}>()
        ).results.map(r => r.user_id)
      : [];
  if (state.link && provider === 'discord') {
    // Linking from the site: add the signed-in character to this Discord.
    await env.DB.prepare(
      'INSERT OR IGNORE INTO discord_chars (discord_id, user_id, created_at) VALUES (?, ?, ?)',
    )
      .bind(accountId, state.link, now)
      .run();
    if (!userId)
      await env.DB.prepare(
        'INSERT OR IGNORE INTO accounts (provider, provider_id, user_id, created_at) VALUES (?, ?, ?, ?)',
      )
        .bind(provider, accountId, state.link, now)
        .run();
    userId = state.link;
  }
  if (!userId && discordChars.length) userId = discordChars[0];

  if (!userId && state.link) {
    // Linking a second provider to a signed-in player.
    await env.DB.prepare(
      'INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind(provider, accountId, state.link, now)
      .run();
    userId = state.link;
  }

  if (!userId && !state.invite && provider === 'discord') {
    // Members of the community's Discord server can sign up without an invite code.
    const home = await communityGuild(env);
    if (!home || !guilds.includes(home))
      return backToApp(
        env,
        state.client,
        state.port,
        {error: home ? 'not_in_server' : 'invite_required'},
        state.ret,
      );
    userId = randomId(14);
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO users (id, role, world, created_at) VALUES (?, ?, ?, ?)',
      ).bind(userId, 'member', env.WORLD, now),
      env.DB.prepare(
        'INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES (?, ?, ?, ?)',
      ).bind(provider, accountId, userId, now),
      env.DB.prepare(
        'INSERT OR IGNORE INTO discord_chars (discord_id, user_id, created_at) VALUES (?, ?, ?)',
      ).bind(accountId, userId, now),
    ]);
  }

  if (!userId) {
    if (!state.invite)
      return backToApp(
        env,
        state.client,
        state.port,
        {error: 'invite_required'},
        state.ret,
      );
    // Spend one use of the invite; fails if someone used the last one meanwhile.
    const used = (await bootstrapAdminCode(env, state.invite))
      ? {grants_admin: 1}
      : await env.DB.prepare(
          'UPDATE invites SET uses_left = uses_left - 1 WHERE code = ? AND uses_left > 0 AND expires_at > ? RETURNING grants_admin',
        )
          .bind(state.invite, now)
          .first<{grants_admin: number}>();
    if (!used)
      return backToApp(env, state.client, state.port, {error: 'bad_invite'});
    userId = randomId(14);
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO users (id, role, world, created_at) VALUES (?, ?, ?, ?)',
      ).bind(userId, used.grants_admin ? 'admin' : 'member', env.WORLD, now),
      env.DB.prepare(
        'INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES (?, ?, ?, ?)',
      ).bind(provider, accountId, userId, now),
    ]);
  }

  const user = await env.DB.prepare(
    'SELECT id, session_gen FROM users WHERE id = ?',
  )
    .bind(userId)
    .first<{id: string; session_gen: number}>();
  if (!user)
    return backToApp(env, state.client, state.port, {error: 'sign_in_failed'});
  const token = await sessionToken(env, user);

  if (state.client === 'overlay' && state.port) {
    // The overlay listens on a loopback port for the token; the browser hands it over.
    return new Response(null, {
      status: 302,
      headers: {
        location: `http://127.0.0.1:${state.port}/done?token=${encodeURIComponent(token)}`,
      },
    });
  }
  const others = discordChars.filter(id => id !== user.id);
  const extra = others.length
    ? (
        await env.DB.prepare(
          `SELECT id, session_gen FROM users WHERE id IN (${others.map(() => '?').join(',')})`,
        )
          .bind(...others)
          .all<{id: string; session_gen: number}>()
      ).results
    : [];
  return new Response(null, {
    status: 302,
    headers: [
      ['location', `${env.APP_URL}${state.ret ?? '/'}`],
      ...(await signedInCookies(env, request, user, extra)),
      ['set-cookie', 'oauth_n=; Path=/auth; Max-Age=0'],
    ],
  });
}

function backToApp(
  env: Env,
  client: 'web' | 'overlay',
  port: number | null,
  q: Record<string, string>,
  returnPath = '/',
): Response {
  const query = new URLSearchParams(q).toString();
  const location =
    client === 'overlay' && port
      ? `http://127.0.0.1:${port}/done?${query}`
      : `${env.APP_URL}${returnPath}?${query}`;
  return new Response(null, {status: 302, headers: {location}});
}

/** Sign out here: the session ends and this character is forgotten on this browser. */
// ---------- one-time sign-in links (from the Discord bot) ----------

const MAGIC_MIN = 15;

/** A link that signs this player in on the site once, within 15 minutes. */
export async function magicLink(
  env: Env,
  user: {id: string},
  openOverlay = false,
  returnPath?: string,
): Promise<string> {
  const row = await env.DB.prepare('SELECT session_gen FROM users WHERE id = ?')
    .bind(user.id)
    .first<{session_gen: number}>();
  const token = await sign(env, {
    k: 'magic',
    uid: user.id,
    gen: row?.session_gen ?? 0,
    n: randomId(12),
    exp: Date.now() + MAGIC_MIN * 60_000,
    ...(openOverlay ? {ov: 1} : {}),
    ...(returnPath ? {r: returnPath} : {}),
  });
  return `${env.APP_URL}/auth/magic?t=${encodeURIComponent(token)}`;
}

/** A path on this site to send someone back to (not another site). */
const safePath = (r: string) =>
  r.startsWith('/') &&
  !r.startsWith('//') &&
  !r.startsWith('/\\') &&
  r.length < 600;

/**
 * GET /auth/move?r=…, on the old address once the site has its own (APP_URL): off to the same page
 * there, still signed in (a one-time sign-in link carries the session across; cookies don't).
 * Without an address of its own, or already on it, it goes back with ?stay=1 so the page stops asking.
 */
export async function moveHome(
  env: Env,
  rawAppUrl: string,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url);
  const returnPath = url.searchParams.get('r') ?? '/';
  const path = safePath(returnPath) ? returnPath : '/';
  const redirectTo = (location: string) =>
    new Response(null, {
      status: 302,
      headers: {location, 'cache-control': 'no-store'},
    });
  if (!rawAppUrl || new URL(rawAppUrl).origin === url.origin)
    return redirectTo(`${path}${path.includes('?') ? '&' : '?'}stay=1`);
  const u = await currentUser(env, request).catch(() => null);
  return redirectTo(
    u ? await magicLink(env, u, false, path) : `${env.APP_URL}${path}`,
  );
}

/** How long a phone code (QR) works: a code on screen signs in whoever scans it, so it's short. */
const PHONE_LINK_MS = 2 * 60_000;

/** The overlay's phone code: signs this player in on a phone once, within 2 minutes, at the overlay view. */
export async function phoneLink(
  env: Env,
  user: {id: string},
): Promise<{url: string; exp: number}> {
  const row = await env.DB.prepare('SELECT session_gen FROM users WHERE id = ?')
    .bind(user.id)
    .first<{session_gen: number}>();
  const exp = Date.now() + PHONE_LINK_MS;
  const t = await sign(env, {
    k: 'magic',
    uid: user.id,
    gen: row?.session_gen ?? 0,
    n: randomId(12),
    exp,
    ph: 1,
  });
  return {url: `${env.APP_URL}/auth/magic?t=${encodeURIComponent(t)}`, exp};
}

/** GET /auth/magic?t=…: sign in and go to the home page (with the Open overlay button). */
export async function useMagicLink(
  env: Env,
  request: Request,
): Promise<Response> {
  const token = new URL(request.url).searchParams.get('t') ?? '';
  const payload = await verify<{
    k: string;
    exp: number;
    uid: string;
    gen: number;
    n: string;
    ov?: number;
    ph?: number;
    r?: string;
  }>(env, token, 'magic');
  const home = (q = '') =>
    new Response(null, {
      status: 302,
      headers: {location: `${env.APP_URL}/${q}`},
    });
  if (!payload) return home('?link=expired');
  // Each link works once.
  const used = await env.DB.prepare(
    'INSERT INTO magic_links (nonce, used_at) VALUES (?, ?) ON CONFLICT(nonce) DO NOTHING RETURNING nonce',
  )
    .bind(payload.n, Date.now())
    .first();
  if (!used) return home('?link=expired');
  const user = await env.DB.prepare(
    'SELECT id, session_gen FROM users WHERE id = ?',
  )
    .bind(payload.uid)
    .first<{id: string; session_gen: number}>();
  if (!user || user.session_gen !== payload.gen) return home('?link=expired');
  // A phone code opens the overlay view (made for a phone); the bot's links open the home page.
  const target =
    payload.r && safePath(payload.r)
      ? payload.r
      : `/${payload.ph ? 'overlay' : payload.ov ? '?open=overlay' : ''}`;
  const h = new Headers([
    ['location', `${env.APP_URL}${target}`],
    ...(await signedInCookies(env, request, user)),
  ]);
  return new Response(null, {status: 302, headers: h});
}

export async function signOutResponse(
  env: Env,
  request: Request,
  userId?: string,
): Promise<Response> {
  const targetUserId = userId ?? (await currentUser(env, request))?.id;
  const rest = (await readAccounts(env, request)).filter(
    ([id]) => id !== targetUserId,
  );
  return json({ok: true}, 200, [
    [
      'set-cookie',
      `sid=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secureFlag(env)}`,
    ],
    [
      'set-cookie',
      rest.length
        ? await accountsCookie(env, rest)
        : `accts=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secureFlag(env)}`,
    ],
  ]);
}

/** A one-minute ticket for opening a WebSocket (the overlay can't send headers on a socket). */
export async function socketTicket(env: Env, u: UserRow) {
  return sign(env, {
    k: 'ticket',
    u: u.id,
    g: u.session_gen,
    exp: Date.now() + 60_000,
  });
}

// ---------- code-only sign-in ----------

/** Wrong codes allowed per network address in 15 minutes. */
const ATTEMPTS = 20;
const WINDOW_MS = 15 * 60_000;

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(d)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/** A new personal key that is neither an invite nor someone else's key. */
async function freshKey(env: Env): Promise<string> {
  for (;;) {
    const k = makeInviteCode(n => crypto.getRandomValues(new Uint8Array(n)));
    const taken = await env.DB.batch([
      env.DB.prepare('SELECT 1 AS x FROM invites WHERE code = ?').bind(k),
      env.DB.prepare(
        "SELECT 1 AS x FROM accounts WHERE provider = 'key' AND provider_id = ?",
      ).bind(await sha256(k)),
    ]);
    if (!taken.some(r => r.results.length)) return k;
  }
}

/** Replaces a player's sign-in key; returns the new key (shown once). */
export async function issueKey(env: Env, userId: string): Promise<string> {
  const key = await freshKey(env);
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM accounts WHERE provider = 'key' AND user_id = ?",
    ).bind(userId),
    env.DB.prepare(
      "INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES ('key', ?, ?, ?)",
    ).bind(await sha256(key), userId, Date.now()),
  ]);
  return key;
}

/**
 * POST /auth/code { code, client } — sign in with a personal key, or join with an invite.
 * A one-use invite becomes the player's key; a shared invite gets them a new key to save.
 * The web gets a session cookie; the overlay app gets the token in the response.
 */
export async function codeSignIn(
  env: Env,
  request: Request,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    code?: string;
    client?: string;
  } | null;
  const code = normalizeInvite(String(body?.code ?? ''));
  const overlay = body?.client === 'overlay';
  const ipAddress = request.headers.get('cf-connecting-ip') ?? 'local';
  const now = Date.now();

  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM auth_attempts WHERE ip = ? AND at > ?',
  )
    .bind(ipAddress, now - WINDOW_MS)
    .first<{n: number}>();
  if ((recent?.n ?? 0) >= ATTEMPTS) return errorJson(429, 'too_many_attempts');
  const wrong = async () => {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO auth_attempts (ip, at) VALUES (?, ?)').bind(
        ipAddress,
        now,
      ),
      env.DB.prepare('DELETE FROM auth_attempts WHERE at < ?').bind(
        now - WINDOW_MS,
      ),
    ]);
    return errorJson(401, 'bad_code');
  };
  if (!code) return wrong();

  const hash = await sha256(code);
  let userId =
    (
      await env.DB.prepare(
        "SELECT user_id FROM accounts WHERE provider = 'key' AND provider_id = ?",
      )
        .bind(hash)
        .first<{user_id: string}>()
    )?.user_id ?? null;
  let newKey: string | null = null;

  if (!userId) {
    // Not a key: try it as an invite.
    const boot = await bootstrapAdminCode(env, code);
    const invite = boot
      ? {grants_admin: 1, uses_left: 0}
      : await env.DB.prepare(
          'UPDATE invites SET uses_left = uses_left - 1 WHERE code = ? AND uses_left > 0 AND expires_at > ? RETURNING grants_admin, uses_left',
        )
          .bind(code, now)
          .first<{grants_admin: number; uses_left: number}>();
    if (!invite) return wrong();
    userId = randomId(14);
    // The last (or only) use of a code makes it this player's key; a code others will
    // still use can't be anyone's key, so they get a fresh one instead.
    const keyIsCode = invite.uses_left === 0;
    const key = keyIsCode ? code : await freshKey(env);
    if (!keyIsCode) newKey = key;
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO users (id, role, world, created_at) VALUES (?, ?, ?, ?)',
      ).bind(userId, invite.grants_admin ? 'admin' : 'member', env.WORLD, now),
      env.DB.prepare(
        "INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES ('key', ?, ?, ?)",
      ).bind(await sha256(key), userId, now),
    ]);
  }

  const u = await env.DB.prepare(
    'SELECT id, session_gen FROM users WHERE id = ?',
  )
    .bind(userId)
    .first<{id: string; session_gen: number}>();
  if (!u) return errorJson(500, 'sign_in_failed');
  const token = await sessionToken(env, u);
  if (overlay) return json({ok: true, token, newKey});
  return json({ok: true, newKey}, 200, await signedInCookies(env, request, u));
}

/** Anyone with the site (or the Discord) can sign up with just an IGN, unless an admin turned it off. */
export async function openSignup(env: Env): Promise<boolean> {
  const r = await env.DB.prepare(
    "SELECT v FROM settings WHERE k = 'open_signup'",
  )
    .first<{v: string}>()
    .catch(() => null);
  return r?.v !== '0';
}

/**
 * POST /auth/quick {ign, guild?, claim?}: the no-code start. A new IGN gets a new account. An IGN
 * that already exists is offered back ("That's me"), and claiming it signs in to that account,
 * except an admin's (they use their key) or one linked to Discord (Sign in with Discord instead).
 */
export async function quickStart(
  env: Env,
  request: Request,
): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    ign?: string;
    guild?: string;
    claim?: boolean;
    client?: string;
  } | null;
  if (!(await openSignup(env))) return errorJson(403, 'signup_closed');
  const ign = clean(body?.ign, LIMITS.ignMax);
  const guild = clean(body?.guild ?? '', LIMITS.guildMax) || null;
  if (!IGN_RE.test(ign)) return errorJson(400, 'bad_ign');
  const overlay = body?.client === 'overlay';
  const ipAddress = request.headers.get('cf-connecting-ip') ?? 'local';
  const now = Date.now();
  const existing = await env.DB.prepare(
    'SELECT id, role FROM users WHERE world = ? AND ign_lower = ?',
  )
    .bind(env.WORLD, ign.toLowerCase())
    .first<{id: string; role: string}>();
  let userId: string;
  if (existing) {
    const viaDiscord = await env.DB.prepare(
      'SELECT 1 AS x FROM discord_chars WHERE user_id = ?',
    )
      .bind(existing.id)
      .first();
    if (existing.role === 'admin') return errorJson(409, 'ign_protected');
    if (viaDiscord) return errorJson(409, 'ign_discord');
    if (!body?.claim) return errorJson(409, 'ign_exists');
    userId = existing.id;
    if (guild)
      await env.DB.prepare('UPDATE users SET guild = ? WHERE id = ?')
        .bind(guild, userId)
        .run();
  } else {
    // A light per-address limit on new accounts.
    const recent = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM auth_attempts WHERE ip = ? AND at > ?',
    )
      .bind(ipAddress, now - WINDOW_MS)
      .first<{n: number}>();
    if ((recent?.n ?? 0) >= ATTEMPTS)
      return errorJson(429, 'too_many_attempts');
    userId = randomId(14);
    try {
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO users (id, role, world, ign, ign_lower, guild, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(userId, 'member', env.WORLD, ign, ign.toLowerCase(), guild, now),
        env.DB.prepare('INSERT INTO auth_attempts (ip, at) VALUES (?, ?)').bind(
          ipAddress,
          now,
        ),
      ]);
    } catch {
      return errorJson(409, 'ign_exists');
    }
  }
  const u = await env.DB.prepare(
    'SELECT id, session_gen FROM users WHERE id = ?',
  )
    .bind(userId)
    .first<{id: string; session_gen: number}>();
  if (!u) return errorJson(500, 'sign_in_failed');
  if (overlay) return json({ok: true, token: await sessionToken(env, u)});
  return json({ok: true}, 200, await signedInCookies(env, request, u));
}

/**
 * Sign up with the shared group link: anyone with it gets a new account and their own key.
 * Every use counts toward the per-address limit, so the link can't be used to mass-create accounts.
 */
export async function groupJoin(env: Env, request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    token?: string;
    client?: string;
  } | null;
  const token = String(body?.token ?? '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 40);
  const overlay = body?.client === 'overlay';
  const ipAddress = request.headers.get('cf-connecting-ip') ?? 'local';
  const now = Date.now();
  const recent = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM auth_attempts WHERE ip = ? AND at > ?',
  )
    .bind(ipAddress, now - WINDOW_MS)
    .first<{n: number}>();
  if ((recent?.n ?? 0) >= ATTEMPTS) return errorJson(429, 'too_many_attempts');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO auth_attempts (ip, at) VALUES (?, ?)').bind(
      ipAddress,
      now,
    ),
    env.DB.prepare('DELETE FROM auth_attempts WHERE at < ?').bind(
      now - WINDOW_MS,
    ),
  ]);
  const link = token
    ? await env.DB.prepare(
        'UPDATE group_links SET uses = uses + 1 WHERE token = ? AND revoked_at IS NULL RETURNING world',
      )
        .bind(token)
        .first<{world: string}>()
    : null;
  if (!link) return errorJson(404, 'bad_link');
  const userId = randomId(14);
  const key = await freshKey(env);
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO users (id, role, world, created_at) VALUES (?, ?, ?, ?)',
    ).bind(userId, 'member', link.world, now),
    env.DB.prepare(
      "INSERT INTO accounts (provider, provider_id, user_id, created_at) VALUES ('key', ?, ?, ?)",
    ).bind(await sha256(key), userId, now),
  ]);
  const t = await sessionToken(env, {id: userId, session_gen: 0});
  if (overlay) return json({ok: true, token: t, newKey: key});
  return json(
    {ok: true, newKey: key},
    200,
    await signedInCookies(env, request, {id: userId, session_gen: 0}),
  );
}
