// Edge Worker: sign-in, profiles, invites, maps, creating queues, and routing each
// WebSocket to its queue object, the lobby or the player's inbox.

import {releaseIgn} from './ign';
import {
  IGN_RE,
  LIMITS,
  mapById,
  type MapPreset,
  makeInviteCode,
  normalizeInvite,
} from '@tq/protocol';
import {setExpMinute} from '@tq/protocol';
import {COMMANDS, interactions, pinMessage} from './bot';
import {botReady, botSettings, discord, post} from './discord';
import {
  codeSignIn,
  currentUser,
  moveHome,
  phoneLink,
  useMagicLink,
  listAccounts,
  signedInCookies,
  switchAccount,
  groupJoin,
  devSignIn,
  inviteUsable,
  issueKey,
  finishOAuth,
  openSignup,
  quickStart,
  providers,
  signOutResponse,
  startOAuth,
  wsTicket,
} from './auth';
import {
  type Env,
  type UserRow,
  type Viewer,
  errorJson,
  json,
  profileOf,
  randomId,
} from './env';
import {logErr} from './log';
import {ogImage, ogParty, partyHtml, reportPage} from './og';
import {addMapFix, mapFixList, mapRules, setMapRule} from './map_fixes';
import {
  findPlayers,
  mapBench,
  mapIndex,
  mapPage,
  playerPage,
  sessionReport,
  setSessionMap,
} from './sessions';
import {partyPage} from './party';

export {QueueObject} from './queue';
export {LobbyObject} from './lobby';
export {InboxObject} from './inbox';

const clean = (t: unknown, max: number) =>
  typeof t === 'string'
    ? t
        // eslint-disable-next-line no-control-regex -- strips control characters from user text on purpose.
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, max)
    : '';

async function body<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

/** Mutating API calls from the web must come from our own pages. */
function sameOrigin(env: Env, req: Request): boolean {
  // Bearer requests (the overlay) carry no cookie, so they can't be forged cross-site.
  if (req.method === 'GET' || req.headers.get('authorization')) return true;
  const origin = req.headers.get('origin');
  return (
    !origin ||
    origin === new URL(env.APP_URL).origin ||
    origin === new URL(req.url).origin
  );
}

/** The overlay app's web view loads the UI from its own origin and calls the API with a bearer token. */
const APP_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

function withCors(req: Request, res: Response): Response {
  const origin = req.headers.get('origin');
  if (!origin || !APP_ORIGINS.has(origin) || res.status === 101) return res;
  const r = new Response(res.body, res);
  r.headers.set('access-control-allow-origin', origin);
  r.headers.set('vary', 'origin');
  return r;
}

export default {
  async fetch(
    req: Request,
    rawEnv: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    if (rawEnv.EXP_MINUTE_MS) setExpMinute(Number(rawEnv.EXP_MINUTE_MS)); // test servers only
    const url = new URL(req.url);
    // Without a configured APP_URL, the app lives wherever it was reached (e.g. workers.dev).
    const env: Env = rawEnv.APP_URL ? rawEnv : {...rawEnv, APP_URL: url.origin};
    const path = url.pathname;
    const origin = req.headers.get('origin');
    // The old address (workers.dev) once the site has its own: pages ask to move (see moveHome), and
    // shared report and party links go straight to the same page there.
    if (path === '/auth/move' && req.method === 'GET')
      return moveHome(env, rawEnv.APP_URL, req);
    const away =
      !!rawEnv.APP_URL &&
      new URL(rawEnv.APP_URL).origin !== url.origin &&
      !/^(localhost|127\.0\.0\.1)$/.test(url.hostname);
    if (away && req.method === 'GET' && /^\/(s|party|og)\//.test(path))
      return Response.redirect(`${env.APP_URL}${path}${url.search}`, 301);
    if (req.method === 'OPTIONS' && origin && APP_ORIGINS.has(origin)) {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': origin,
          'access-control-allow-methods': 'GET, POST, PUT, DELETE',
          'access-control-allow-headers': 'authorization, content-type',
          'access-control-max-age': '86400',
          vary: 'origin',
        },
      });
    }
    // Report links: the page with its link-preview tags, and the picture Discord shows.
    const og = path.match(/^\/og\/s\/([A-Za-z0-9_-]{6,20})\.png$/);
    if (og && req.method === 'GET')
      return ogImage(env, req, og[1], p => ctx.waitUntil(p)).catch(e => {
        console.error(e);
        return new Response('error', {status: 500});
      });
    const rp = path.match(/^\/s\/([A-Za-z0-9_-]{6,20})$/);
    if (rp && req.method === 'GET' && env.ASSETS)
      return reportPage(env, req, rp[1]).catch(e => {
        console.error(e);
        return env.ASSETS!.fetch(req);
      });
    const opg = path.match(/^\/og\/party\/([A-Za-z0-9_-]{6,20})\.png$/);
    if (opg && req.method === 'GET')
      return ogParty(env, req, opg[1], p => ctx.waitUntil(p)).catch(e => {
        console.error(e);
        return new Response('error', {status: 500});
      });
    const pp = path.match(/^\/party\/([A-Za-z0-9_-]{6,20})$/);
    if (pp && req.method === 'GET' && env.ASSETS)
      return partyHtml(env, req, pp[1]).catch(e => {
        console.error(e);
        return env.ASSETS!.fetch(req);
      });
    if (path === '/discord/interactions' && req.method === 'POST')
      return interactions(env, req, ctx).catch(e => {
        console.error(e);
        return new Response('error', {status: 500});
      });
    return withCors(req, await route(req, env, url, path));
  },
} satisfies ExportedHandler<Env>;

async function route(
  req: Request,
  env: Env,
  url: URL,
  path: string,
): Promise<Response> {
  try {
    if (path.startsWith('/auth/')) return await authRoutes(env, req, path);
    if (path.startsWith('/api/')) {
      if (!sameOrigin(env, req)) return errorJson(403, 'bad_origin');
      return await apiRoutes(env, req, path, url);
    }
    if (path.startsWith('/ws/')) return await wsRoutes(env, req, path);
    return env.ASSETS
      ? env.ASSETS.fetch(req)
      : new Response('not found', {status: 404});
  } catch (e) {
    console.error(e);
    return errorJson(500, 'server_error');
  }
}

// ---------- /auth ----------

async function authRoutes(
  env: Env,
  req: Request,
  path: string,
): Promise<Response> {
  if (path === '/auth/providers')
    return json({...providers(env), quick: await openSignup(env)});
  if (path === '/auth/quick' && req.method === 'POST')
    return quickStart(env, req);
  if (path === '/auth/magic' && req.method === 'GET')
    return useMagicLink(env, req);
  if (path === '/auth/dev') return devSignIn(env, req);
  if (path === '/auth/code' && req.method === 'POST') {
    if (
      !sameOrigin(env, req) &&
      !APP_ORIGINS.has(req.headers.get('origin') ?? '')
    )
      return errorJson(403, 'bad_origin');
    return codeSignIn(env, req);
  }
  if (path === '/auth/join' && req.method === 'POST') {
    if (
      !sameOrigin(env, req) &&
      !APP_ORIGINS.has(req.headers.get('origin') ?? '')
    )
      return errorJson(403, 'bad_origin');
    return groupJoin(env, req);
  }
  if (path === '/auth/logout' && req.method === 'POST')
    return signOutResponse(env, req);
  if (path === '/auth/accounts' && req.method === 'GET')
    return listAccounts(env, req);
  if (path === '/auth/switch' && req.method === 'POST') {
    if (!sameOrigin(env, req)) return errorJson(403, 'bad_origin');
    return switchAccount(env, req);
  }
  const m = path.match(/^\/auth\/(google|discord)\/(start|callback)$/);
  if (m) {
    const p = m[1] as 'google' | 'discord';
    return m[2] === 'start'
      ? startOAuth(env, req, p)
      : finishOAuth(env, req, p);
  }
  return errorJson(404, 'not_found');
}

// ---------- /api ----------

async function apiRoutes(
  env: Env,
  req: Request,
  path: string,
  url: URL,
): Promise<Response> {
  if (path === '/api/invite-check') {
    const code = normalizeInvite(url.searchParams.get('code') ?? '');
    if (!code) return json({ok: false});
    return json({ok: await inviteUsable(env, code), code});
  }

  // Problem reports for the developer, with a key whose fingerprint the admin set (never the key itself).
  if (path === '/api/bugs/export' && req.method === 'GET') {
    const key = req.headers.get('x-dev-key') ?? '';
    const want = await env.DB.prepare(
      "SELECT v FROM settings WHERE k = 'dev_key_hash'",
    )
      .first<{v: string}>()
      .catch(() => null);
    if (!want?.v || key.length < 32 || (await sha256hex(key)) !== want.v)
      return errorJson(403, 'bad_key');
    return json(await bugExport(env, url));
  }

  if (path === '/api/exp/glyphs' && req.method === 'GET') {
    // Tables from migrations 0013 and 0014. If they're missing, share nothing rather than fail.
    const none = (e: unknown) => {
      logErr('glyph tables')(e);
      return {results: [] as Array<{digit: string; shape: string; u: string}>};
    };
    const [rows, wrong] = await Promise.all([
      env.DB.prepare(
        'SELECT digit, shape, user_id AS u FROM level_glyphs ORDER BY at DESC LIMIT 2000',
      )
        .all<{digit: string; shape: string; u: string}>()
        .catch(none),
      env.DB.prepare(
        'SELECT digit, shape, user_id AS u FROM level_glyphs_wrong ORDER BY at DESC LIMIT 2000',
      )
        .all<{digit: string; shape: string; u: string}>()
        .catch(none),
    ]);
    return json(
      {glyphs: trustedGlyphs(rows.results ?? [], wrong.results ?? [])},
      200,
      {'cache-control': 'public, max-age=600'},
    );
  }

  // A session's report: public to anyone with the link (the id is random and unlisted).
  const sm = path.match(/^\/api\/s\/([A-Za-z0-9_-]{6,20})$/);
  if (sm && req.method === 'GET') {
    const viewer = await currentUser(env, req).catch(() => null);
    const r = await sessionReport(env, sm[1], viewer?.id);
    return r
      ? json(r, 200, {'cache-control': 'private, no-cache'})
      : errorJson(404, 'not_found');
  }

  // A party log: public to anyone with the link, like a report.
  const pm = path.match(/^\/api\/party\/([A-Za-z0-9_-]{6,20})$/);
  if (pm && req.method === 'GET') {
    const r = await partyPage(env, pm[1]);
    return r
      ? json(r, 200, {'cache-control': 'private, no-cache'})
      : errorJson(404, 'not_found');
  }

  // Map pages, parse pools and player pages: public, like the reports.
  const sizeQ = () =>
    [1, 2, 4].includes(Number(url.searchParams.get('size')))
      ? Number(url.searchParams.get('size'))
      : 1; // party size: 1 solo, 2 for 2–3, 4 for 4–6
  const daysQ = () =>
    Math.max(
      0,
      Math.min(3650, Math.floor(Number(url.searchParams.get('days')) || 0)),
    ); // 0: all time
  if (path === '/api/maps/played' && req.method === 'GET')
    return json(await mapIndex(env, sizeQ(), daysQ()), 200, {
      'cache-control': 'public, max-age=120',
    });
  if (path === '/api/search' && req.method === 'GET') {
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 20);
    return json({players: await findPlayers(env, q)}, 200, {
      'cache-control': 'public, max-age=60',
    });
  }
  const mb = path.match(/^\/api\/maps\/([a-z0-9-]{2,80})\/(bench|page)$/);
  if (mb && req.method === 'GET') {
    const lvq = url.searchParams.get('lv');
    const lv = lvq && /^\d{1,3}$/.test(lvq) ? Number(lvq) : null;
    const meQ = (url.searchParams.get('me') ?? '').slice(0, 20);
    const r =
      mb[2] === 'bench'
        ? lv === null
          ? null
          : await mapBench(env, mb[1], lv)
        : await mapPage(env, mb[1], lv, sizeQ(), daysQ(), meQ);
    return r
      ? json(r, 200, {'cache-control': 'public, max-age=120'})
      : errorJson(404, 'not_found');
  }
  const pp = path.match(/^\/api\/players\/([^/]{2,20})$/);
  if (pp && req.method === 'GET') {
    const r = await playerPage(env, decodeURIComponent(pp[1]));
    return r
      ? json(r, 200, {'cache-control': 'public, max-age=60'})
      : errorJson(404, 'not_found');
  }

  // Learned map corrections, for every overlay.
  if (path === '/api/map-rules' && req.method === 'GET')
    return json({rules: await mapRules(env)}, 200, {
      'cache-control': 'public, max-age=300',
    });

  const me = await currentUser(env, req);
  if (!me) return errorJson(401, 'signed_out');

  // A player picked another map than the one read off their minimap: the server learns from it.
  if (path === '/api/map-fix' && req.method === 'POST') {
    const b = await body<{read?: string; guess?: string; map?: string}>(req);
    if (
      !b ||
      typeof b.read !== 'string' ||
      typeof b.map !== 'string' ||
      b.read.length > 300
    )
      return errorJson(400, 'bad_input');
    const n = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM map_fixes WHERE user_id = ? AND at > ?',
    )
      .bind(me.id, Date.now() - 86_400_000)
      .first<{n: number}>();
    if ((n?.n ?? 0) >= 30) return errorJson(429, 'rate_limited');
    return json({
      ok: true,
      rule: await addMapFix(env, me.id, b.read, String(b.guess ?? ''), b.map),
    });
  }

  // The owner names the map of a finished session.
  const sx = path.match(/^\/api\/s\/([A-Za-z0-9_-]{6,20})\/map$/);
  if (sx && req.method === 'POST') {
    const b = await body<{map?: string}>(req);
    const err = await setSessionMap(env, sx[1], me.id, String(b?.map ?? ''));
    return err
      ? errorJson(err === 'not_found' ? 404 : 400, err)
      : json({ok: true});
  }

  if (path === '/api/exp/glyphs' && req.method === 'POST') {
    // Level digit shapes this player's overlay learned (from a confirmed or typed level), and
    // shared shapes it found to be wrong (the player corrected a level read with one).
    const b = await body<{
      glyphs?: Array<{digit: string; shape: string[]}>;
      wrong?: Array<{digit: string; shape: string[]}>;
    }>(req);
    const valid = (g: {digit: string; shape: string[]} | undefined) =>
      typeof g?.digit === 'string' &&
      /^\d$/.test(g.digit) &&
      validShape(g.shape);
    const ok = (Array.isArray(b?.glyphs) ? b!.glyphs.slice(0, 3) : []).filter(
      valid,
    );
    const bad = (Array.isArray(b?.wrong) ? b!.wrong.slice(0, 3) : []).filter(
      valid,
    );
    if (!ok.length && !bad.length) return errorJson(400, 'bad_input');
    const n = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM level_glyphs WHERE user_id = ? AND at > ?',
    )
      .bind(me.id, Date.now() - 86_400_000)
      .first<{n: number}>();
    if ((n?.n ?? 0) >= 30) return errorJson(429, 'rate_limited');
    for (const g of ok)
      await env.DB.prepare(
        'INSERT OR IGNORE INTO level_glyphs (digit, shape, user_id, at) VALUES (?, ?, ?, ?)',
      )
        .bind(g.digit, g.shape.join('/'), me.id, Date.now())
        .run();
    for (const g of bad)
      await env.DB.prepare(
        'INSERT OR IGNORE INTO level_glyphs_wrong (digit, shape, user_id, at) VALUES (?, ?, ?, ?)',
      )
        .bind(g.digit, g.shape.join('/'), me.id, Date.now())
        .run();
    return json({ok: true});
  }

  if (path === '/api/bugs' && req.method === 'POST') {
    // A player's problem report: at most 10 a day each.
    const b = await body<{
      kind: string;
      note?: string;
      info: unknown;
      image?: string;
    }>(req);
    const info = JSON.stringify(b?.info ?? {});
    const image =
      typeof b?.image === 'string' &&
      /^data:image\/(png|jpeg);base64,/.test(b.image) &&
      b.image.length <= 1_600_000
        ? b.image
        : null;
    if (!b || !/^[a-z]{2,16}$/.test(b.kind ?? '') || info.length > 20_000)
      return errorJson(400, 'bad_input');
    const n = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM bug_reports WHERE user_id = ? AND created_at > ?',
    )
      .bind(me.id, Date.now() - 86_400_000)
      .first<{n: number}>();
    if ((n?.n ?? 0) >= 10) return errorJson(429, 'rate_limited');
    const id = randomId(10);
    await env.DB.prepare(
      'INSERT INTO bug_reports (id, user_id, ign, created_at, kind, note, info, image) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(
        id,
        me.id,
        me.ign ?? null,
        Date.now(),
        b.kind,
        clean(b.note ?? '', 1000),
        info,
        image,
      )
      .run();
    return json({ok: true, id});
  }

  if (path === '/api/me' && req.method === 'GET') {
    // Note the visit for the admin's player list, at most once an hour.
    await env.DB.prepare(
      'UPDATE users SET last_seen = ? WHERE id = ? AND (last_seen IS NULL OR last_seen < ?)',
    )
      .bind(Date.now(), me.id, Date.now() - 3_600_000)
      .run();
    // Opening the app renews a cookie session for another 30 days, so regular players stay signed in.
    // It also remembers this character on this browser (for players with more than one).
    const renew = !req.headers.get('authorization')
      ? await signedInCookies(env, req, me)
      : undefined;
    return json(await meInfo(env, me), 200, renew);
  }
  if (path === '/api/ticket' && req.method === 'POST')
    return json({ticket: await wsTicket(env, me)});
  // The overlay's "your EXP on your phone" code: a one-time sign-in link that works for 2 minutes.
  if (path === '/api/phone-link' && req.method === 'POST')
    return json(await phoneLink(env, me));
  if (path === '/api/logout-everywhere' && req.method === 'POST') {
    await env.DB.prepare(
      'UPDATE users SET session_gen = session_gen + 1 WHERE id = ?',
    )
      .bind(me.id)
      .run();
    return signOutResponse(env, req, me.id);
  }

  if (path === '/api/players' && req.method === 'GET') {
    // Registered players on this world, for a leader's "Add player" picker. Profile fields only.
    const rows = await env.DB.prepare(
      'SELECT id AS userId, ign, guild FROM users WHERE world = ? AND ign IS NOT NULL ORDER BY ign_lower LIMIT 2000',
    )
      .bind(me.world)
      .all();
    return json(rows.results);
  }

  if (path === '/api/discord/link-code' && req.method === 'POST') {
    // A short code to type in Discord (/link code:…), so the bot knows this Discord is you. 10 minutes.
    const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = [...bytes].map(b => alphabet[b % alphabet.length]).join('');
    const expiresAt = Date.now() + 10 * 60_000;
    await env.DB.batch([
      env.DB.prepare(
        'DELETE FROM link_codes WHERE user_id = ? OR expires_at < ?',
      ).bind(me.id, Date.now()),
      env.DB.prepare(
        'INSERT INTO link_codes (code, user_id, expires_at) VALUES (?, ?, ?)',
      ).bind(code, me.id, expiresAt),
    ]);
    return json({code, expiresAt});
  }

  if (path === '/api/key' && req.method === 'POST') {
    // A new personal sign-in key; the old one stops working.
    return json({key: await issueKey(env, me.id)});
  }

  if (path === '/api/profile' && req.method === 'PUT') {
    const b = await body<{ign: string; guild?: string; claim?: boolean}>(req);
    const ign = clean(b?.ign, LIMITS.ignMax);
    const guild = clean(b?.guild ?? '', LIMITS.guildMax) || null;
    if (!IGN_RE.test(ign)) return errorJson(400, 'bad_ign');
    const taken = await env.DB.prepare(
      'SELECT id, role FROM users WHERE world = ? AND ign_lower = ? AND id != ?',
    )
      .bind(me.world, ign.toLowerCase(), me.id)
      .first<{id: string; role: string}>();
    if (taken && !b?.claim) return errorJson(409, 'ign_taken');
    if (taken) {
      const e = await releaseIgn(env, me.world, ign, me.id);
      if (e) return errorJson(409, e);
      await env.DB.prepare(
        'UPDATE users SET ign = ?, ign_lower = ?, guild = ? WHERE id = ?',
      )
        .bind(ign, ign.toLowerCase(), guild, me.id)
        .run();
      return json(await meInfo(env, {...me, ign, guild}));
    }
    await env.DB.prepare(
      'UPDATE users SET ign = ?, ign_lower = ?, guild = ? WHERE id = ?',
    )
      .bind(ign, ign.toLowerCase(), guild, me.id)
      .run();
    return json(await meInfo(env, {...me, ign, guild}));
  }

  if (path === '/api/maps' && req.method === 'GET')
    return json(await mapList(env));

  if (path === '/api/queues' && req.method === 'POST') {
    const profile = profileOf(me);
    if (!profile) return errorJson(400, 'no_profile');
    const b = await body<{
      mapId?: string;
      channel?: number;
      note?: string;
      leaderTakesSpot?: boolean;
      leaderInParty?: boolean;
      autoCall?: boolean;
      namedSpots?: boolean;
      room?: {name?: string; size?: number | null};
    }>(req);
    if (!b?.room) return errorJson(403, 'queues_gone'); // rooms only: queues are gone
    const room = b?.room
      ? {
          name: clean(b.room.name ?? '', LIMITS.roomNameMax),
          size: b.room.size ?? null,
        }
      : undefined;
    // Rooms don't need a map or channel (channel 0 = none); queues always do.
    const channel = room && !b?.channel ? 0 : Math.floor(Number(b?.channel));
    if (
      !(room && channel === 0) &&
      !(channel >= 1 && channel <= LIMITS.channelMax)
    )
      return errorJson(400, 'bad_channel');
    // A room's map is one of the game's training maps (or none); a queue's is one of the presets.
    const gm = room ? mapById(b?.mapId) : undefined;
    const preset = room
      ? {id: gm?.id ?? '', name: gm?.name ?? '', slots: []}
      : (await mapList(env)).find(m => m.id === b?.mapId);
    if (!preset) return errorJson(400, 'bad_map');
    // Spots are unnamed (Spot 1, Spot 2…) unless the leader asks for the map's spot names.
    const map = b?.namedSpots
      ? preset
      : {
          ...preset,
          slots: preset.slots.map((_, i) => ({tag: `Spot ${i + 1}`})),
        };
    const leads = await env.DB.prepare(
      "SELECT id FROM queues WHERE leader_id = ? AND status != 'closed'",
    )
      .bind(me.id)
      .first<{id: string}>();
    if (leads) return errorJson(409, 'already_leading', {queueId: leads.id});
    const inQueue = await env.DB.prepare(
      "SELECT q.id FROM queue_members m JOIN queues q ON q.id = m.queue_id WHERE m.user_id = ? AND q.status != 'closed'",
    )
      .bind(me.id)
      .first<{id: string}>();
    if (inQueue)
      return errorJson(409, 'in_another_queue', {queueId: inQueue.id});
    const id = randomId(10);
    const stub = env.QUEUE.get(env.QUEUE.idFromName(id));
    const r = await stub.fetch('https://queue/init', {
      method: 'POST',
      body: JSON.stringify({
        id,
        leader: profile,
        preset: map,
        world: me.world,
        channel,
        note: clean(b?.note ?? '', LIMITS.noteMax),
        leaderTakesSpot: b?.leaderTakesSpot !== false,
        leaderInParty: b?.leaderInParty !== false,
        autoCall: b?.autoCall !== false,
        room,
      }),
    });
    if (!r.ok) return errorJson(500, 'create_failed');
    return json({id, summary: await r.json()});
  }

  const sub = path.match(/^\/api\/queues\/([a-z0-9]{6,16})\/subscribe$/);
  if (sub) {
    const queueId = sub[1];
    const q = await env.DB.prepare('SELECT status FROM queues WHERE id = ?')
      .bind(queueId)
      .first<{status: string}>();
    if (!q || q.status === 'closed') return errorJson(404, 'no_queue');
    const on = req.method === 'PUT';
    if (!on && req.method !== 'DELETE') return errorJson(405, 'method');
    await env.DB.prepare(
      on
        ? 'INSERT OR IGNORE INTO subscriptions (user_id, queue_id, created_at) VALUES (?, ?, ?)'
        : 'DELETE FROM subscriptions WHERE user_id = ? AND queue_id = ?',
    )
      .bind(...(on ? [me.id, queueId, Date.now()] : [me.id, queueId]))
      .run();
    const c = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM subscriptions WHERE queue_id = ?',
    )
      .bind(queueId)
      .first<{n: number}>();
    await env.QUEUE.get(env.QUEUE.idFromName(queueId)).fetch(
      'https://queue/subscribers',
      {
        method: 'POST',
        body: JSON.stringify({userId: me.id, on, count: c?.n ?? 0}),
      },
    );
    return json({ok: true, subscribed: on});
  }

  // Your own finished EXP sessions, newest first (kept 30 days).
  if (path === '/api/exp/sessions' && req.method === 'GET') {
    const r = await env.DB.prepare(
      'SELECT started_at AS startedAt, ended_at AS endedAt, act_ms AS act, g, gained_pct AS gainedPct, lv_from AS fromLv, lv_to AS toLv, deaths, place, slug AS id, map_id AS map FROM exp_sessions WHERE user_id = ? ORDER BY ended_at DESC LIMIT 50',
    )
      .bind(me.id)
      .all();
    return json({sessions: r.results ?? []});
  }

  // A room's "Today" on the meter: each member's finished sessions since `since` (their local
  // midnight, sent by the client), keyed by entry id. Only for people in that queue or room.
  const today = path.match(/^\/api\/queues\/([a-z0-9]{6,16})\/today$/);
  if (today && req.method === 'GET') {
    const queueId = today[1];
    const since =
      Number(url.searchParams.get('since')) || Date.now() - 86_400_000;
    const inIt = await env.DB.prepare(
      'SELECT 1 FROM queue_members WHERE queue_id = ? AND user_id = ?',
    )
      .bind(queueId, me.id)
      .first();
    if (!inIt) return errorJson(403, 'not_in_queue');
    const r = await env.DB.prepare(
      'SELECT s.user_id AS uid, SUM(s.g) AS g, SUM(s.act_ms) AS act, SUM(s.deaths) AS d, COUNT(*) AS n FROM exp_sessions s JOIN queue_members m ON m.user_id = s.user_id AND m.queue_id = ? WHERE s.ended_at >= ? GROUP BY s.user_id',
    )
      .bind(queueId, Math.max(since, Date.now() - 2 * 86_400_000))
      .all<{uid: string; g: number; act: number; d: number; n: number}>();
    const out: Record<string, {g: number; act: number; d: number; n: number}> =
      {};
    for (const x of r.results ?? [])
      out[`u:${x.uid}`] = {g: x.g, act: x.act, d: x.d, n: x.n};
    return json({today: out});
  }

  // ----- admin -----
  if (path.startsWith('/api/admin/')) {
    if (me.role !== 'admin') return errorJson(403, 'admin_only');
    if (path === '/api/admin/invites' && req.method === 'GET') {
      const rows = await env.DB.prepare(
        'SELECT code, uses_left AS usesLeft, expires_at AS expiresAt, grants_admin AS grantsAdmin, created_at AS createdAt FROM invites WHERE expires_at > ? ORDER BY created_at DESC LIMIT 100',
      )
        .bind(Date.now())
        .all();
      return json(rows.results);
    }
    if (path === '/api/admin/invites' && req.method === 'POST') {
      const b = await body<{uses?: number; days?: number; admin?: boolean}>(
        req,
      );
      const uses = Math.min(100, Math.max(1, Math.floor(Number(b?.uses ?? 1))));
      const days = Math.min(90, Math.max(1, Math.floor(Number(b?.days ?? 7))));
      const code = makeInviteCode(n =>
        crypto.getRandomValues(new Uint8Array(n)),
      );
      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO invites (code, created_by, uses_left, expires_at, grants_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).bind(
          code,
          me.id,
          uses,
          now + days * 86_400_000,
          b?.admin ? 1 : 0,
          now,
        ),
        env.DB.prepare(
          'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
        ).bind(
          me.id,
          'invite',
          JSON.stringify({code, uses, days, admin: !!b?.admin}),
          now,
        ),
      ]);
      return json({code, usesLeft: uses, expiresAt: now + days * 86_400_000});
    }
    if (path === '/api/admin/group-link') {
      // One shared sign-up link at a time. POST makes a new one (the old one stops working); DELETE turns it off.
      if (req.method === 'GET') {
        const row = await env.DB.prepare(
          'SELECT token, uses, created_at AS createdAt FROM group_links WHERE world = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1',
        )
          .bind(me.world)
          .first();
        return json(row ?? null);
      }
      if (req.method === 'POST' || req.method === 'DELETE') {
        const now = Date.now();
        const stmts = [
          env.DB.prepare(
            'UPDATE group_links SET revoked_at = ? WHERE world = ? AND revoked_at IS NULL',
          ).bind(now, me.world),
        ];
        const token = randomId(24);
        if (req.method === 'POST')
          stmts.push(
            env.DB.prepare(
              'INSERT INTO group_links (token, world, created_by, created_at) VALUES (?, ?, ?, ?)',
            ).bind(token, me.world, me.id, now),
          );
        stmts.push(
          env.DB.prepare(
            'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
          ).bind(
            me.id,
            req.method === 'POST' ? 'group_link_new' : 'group_link_off',
            '',
            now,
          ),
        );
        await env.DB.batch(stmts);
        return json(
          req.method === 'POST' ? {token, uses: 0, createdAt: now} : null,
        );
      }
    }
    if (path === '/api/admin/discord' && req.method === 'GET') {
      const st = await botSettings(env);
      const perms = 2048 + 8192 + 16384 + 65536 + 131072; // send messages, manage messages (pin), embed links, read history, mention the ping role
      return json({
        ready: botReady(env),
        appId: env.DISCORD_CLIENT_ID ?? null,
        signIn: !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET),
        interactionsUrl: `${env.APP_URL}/discord/interactions`,
        redirectUrl: `${env.APP_URL}/auth/discord/callback`,
        inviteUrl: env.DISCORD_CLIENT_ID
          ? `https://discord.com/oauth2/authorize?client_id=${env.DISCORD_CLIENT_ID}&scope=bot+applications.commands&permissions=${perms}`
          : null,
        ...st,
      });
    }
    if (path === '/api/admin/discord' && req.method === 'PUT') {
      const b = await body<{channelId?: string; roleId?: string}>(req);
      const snow = (v: unknown) => {
        const x = String(v ?? '').trim();
        return x === '' ? '' : /^\d{15,22}$/.test(x) ? x : null;
      };
      const ch = snow(b?.channelId),
        role = snow(b?.roleId);
      if (ch === null || role === null) return errorJson(400, 'bad_input');
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO settings (k, v) VALUES ('discord_channel', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
        ).bind(ch),
        env.DB.prepare(
          "INSERT INTO settings (k, v) VALUES ('discord_role', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
        ).bind(role),
        env.DB.prepare(
          'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
        ).bind(
          me.id,
          'discord_settings',
          JSON.stringify({ch, role}),
          Date.now(),
        ),
      ]);
      return json({ok: true});
    }
    if (path === '/api/admin/discord/commands' && req.method === 'POST') {
      if (!botReady(env)) return errorJson(400, 'bot_not_ready');
      const r = await discord(
        env,
        'PUT',
        `/applications/${env.DISCORD_CLIENT_ID}/commands`,
        COMMANDS,
      );
      return r
        ? json({ok: true, count: Array.isArray(r) ? r.length : COMMANDS.length})
        : errorJson(502, 'discord_error');
    }
    if (path === '/api/admin/discord/test' && req.method === 'POST') {
      if (!botReady(env)) return errorJson(400, 'bot_not_ready');
      const st = await botSettings(env);
      if (!st.channelId) return errorJson(400, 'no_channel');
      const id = await post(env, st.channelId, {
        content:
          'partyquest.gg bot is set up ✓ Open rooms will appear in this channel.',
      });
      return id ? json({ok: true}) : errorJson(502, 'discord_error');
    }
    // ----- problem reports -----
    if (path === '/api/admin/bugs' && req.method === 'GET') {
      const rows = await env.DB.prepare(
        'SELECT id, ign, created_at AS createdAt, kind, note, info, image IS NOT NULL AS hasImage FROM bug_reports ORDER BY created_at DESC LIMIT 100',
      ).all();
      return json(rows.results);
    }
    if (path === '/api/admin/bugs/export' && req.method === 'GET') {
      return new Response(JSON.stringify(await bugExport(env, url)), {
        headers: {
          'content-type': 'application/json',
          'content-disposition': `attachment; filename="problem-reports-${new Date().toISOString().slice(0, 10)}.json"`,
        },
      });
    }
    const bugImg = path.match(/^\/api\/admin\/bugs\/([a-z0-9]{6,16})\/image$/);
    if (bugImg && req.method === 'GET') {
      const r = await env.DB.prepare(
        'SELECT image FROM bug_reports WHERE id = ?',
      )
        .bind(bugImg[1])
        .first<{image: string | null}>();
      const m = r?.image?.match(/^data:(image\/(?:png|jpeg));base64,(.*)$/);
      if (!m) return new Response('not found', {status: 404});
      return new Response(
        Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)),
        {
          headers: {
            'content-type': m[1],
            'cache-control': 'private, max-age=3600',
          },
        },
      );
    }
    const bugDel = path.match(/^\/api\/admin\/bugs\/([a-z0-9]{6,16})$/);
    if (bugDel && req.method === 'DELETE') {
      await env.DB.prepare('DELETE FROM bug_reports WHERE id = ?')
        .bind(bugDel[1])
        .run();
      return json({ok: true});
    }
    if (
      path === '/api/admin/dev-key' &&
      (req.method === 'GET' || req.method === 'PUT')
    ) {
      // Only a fingerprint (SHA-256) of the developer's key is stored here.
      if (req.method === 'PUT') {
        const b = await body<{hash: string}>(req);
        const h = (b?.hash ?? '').trim().toLowerCase();
        if (h && !/^[0-9a-f]{64}$/.test(h)) return errorJson(400, 'bad_input');
        await env.DB.prepare(
          "INSERT INTO settings (k, v) VALUES ('dev_key_hash', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
        )
          .bind(h)
          .run();
      }
      const r = await env.DB.prepare(
        "SELECT v FROM settings WHERE k = 'dev_key_hash'",
      )
        .first<{v: string}>()
        .catch(() => null);
      return json({set: !!r?.v});
    }
    if (
      path === '/api/admin/signup' &&
      (req.method === 'GET' || req.method === 'PUT')
    ) {
      if (req.method === 'PUT') {
        const b = await body<{open: boolean}>(req);
        await env.DB.batch([
          env.DB.prepare(
            "INSERT INTO settings (k, v) VALUES ('open_signup', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
          ).bind(b?.open ? '1' : '0'),
          env.DB.prepare(
            'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
          ).bind(
            me.id,
            b?.open ? 'signup_open' : 'signup_closed',
            '',
            Date.now(),
          ),
        ]);
      }
      return json({open: await openSignup(env)});
    }
    if (path === '/api/admin/discord/pin' && req.method === 'POST') {
      // A pinned message anyone can tap to open the overlay (the bot asks their IGN the first time).
      if (!botReady(env)) return errorJson(400, 'bot_not_ready');
      const st = await botSettings(env);
      if (!st.channelId) return errorJson(400, 'no_channel');
      const id = await post(env, st.channelId, pinMessage());
      if (!id) return errorJson(502, 'discord_error');
      const pinned =
        (await discord(
          env,
          'PUT',
          `/channels/${st.channelId}/messages/pins/${id}`,
        )) ??
        (await discord(env, 'PUT', `/channels/${st.channelId}/pins/${id}`));
      return json({ok: true, pinned: !!pinned});
    }
    if (path === '/api/admin/reset-key' && req.method === 'POST') {
      const b = await body<{ign?: string; userId?: string}>(req);
      const ign = clean(b?.ign ?? '', LIMITS.ignMax).toLowerCase();
      const u = b?.userId
        ? await env.DB.prepare(
            "SELECT id, COALESCE(ign, '(no profile yet)') AS ign FROM users WHERE world = ? AND id = ?",
          )
            .bind(me.world, b.userId)
            .first<{id: string; ign: string}>()
        : await env.DB.prepare(
            'SELECT id, ign FROM users WHERE world = ? AND ign_lower = ?',
          )
            .bind(me.world, ign)
            .first<{id: string; ign: string}>();
      if (!u) return errorJson(404, 'no_player');
      const key = await issueKey(env, u.id);
      // Sign the player out everywhere, so only the new key works.
      await env.DB.batch([
        env.DB.prepare(
          'UPDATE users SET session_gen = session_gen + 1 WHERE id = ?',
        ).bind(u.id),
        env.DB.prepare(
          'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
        ).bind(
          me.id,
          'reset_key',
          JSON.stringify({user: u.id, ign: u.ign}),
          Date.now(),
        ),
      ]);
      return json({ign: u.ign, key});
    }
    if (path === '/api/admin/role' && req.method === 'POST') {
      const b = await body<{userId?: string; role?: string}>(req);
      if (!b?.userId || (b.role !== 'admin' && b.role !== 'member'))
        return errorJson(400, 'bad_input');
      // You can't remove your own admin role, so there is always at least one admin.
      if (b.userId === me.id) return errorJson(400, 'own_role');
      const u = await env.DB.prepare(
        'SELECT id, ign FROM users WHERE world = ? AND id = ?',
      )
        .bind(me.world, b.userId)
        .first<{id: string; ign: string | null}>();
      if (!u) return errorJson(404, 'no_player');
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET role = ? WHERE id = ?').bind(
          b.role,
          u.id,
        ),
        env.DB.prepare(
          'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
        ).bind(
          me.id,
          'set_role',
          JSON.stringify({user: u.id, ign: u.ign, role: b.role}),
          Date.now(),
        ),
      ]);
      return json({ok: true, role: b.role});
    }
    if (path === '/api/admin/players' && req.method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT u.id, u.ign, u.guild, u.role, u.created_at AS joinedAt, u.last_seen AS lastSeen,
                (SELECT q.map_name || ' · Ch ' || q.channel FROM queue_members m JOIN queues q ON q.id = m.queue_id
                  WHERE m.user_id = u.id AND q.status != 'closed' ORDER BY q.updated_at DESC LIMIT 1) AS inQueue,
                (SELECT q.id FROM queue_members m JOIN queues q ON q.id = m.queue_id
                  WHERE m.user_id = u.id AND q.status != 'closed' ORDER BY q.updated_at DESC LIMIT 1) AS queueId
         FROM users u WHERE u.world = ? ORDER BY u.ign_lower IS NULL, u.ign_lower, u.created_at`,
      )
        .bind(me.world)
        .all();
      return json(rows.results);
    }
    if (path === '/api/admin/map-fixes' && req.method === 'GET')
      return json({fixes: await mapFixList(env)});
    if (path === '/api/admin/map-rules' && req.method === 'POST') {
      const b = await body<{key?: string; map?: string | null}>(req);
      if (!b || typeof b.key !== 'string' || b.key.length > 120)
        return errorJson(400, 'bad_input');
      const ok = await setMapRule(
        env,
        b.key,
        typeof b.map === 'string' ? b.map : null,
      );
      if (ok)
        await env.DB.prepare(
          'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
        )
          .bind(
            me.id,
            b.map ? 'map_rule' : 'map_rule_off',
            JSON.stringify({key: b.key, map: b.map ?? null}),
            Date.now(),
          )
          .run();
      return ok ? json({ok: true}) : errorJson(400, 'bad_map');
    }
    const delMap = path.match(/^\/api\/admin\/maps\/([a-z0-9-]{1,40})$/);
    if (delMap && req.method === 'DELETE') {
      // Open queues keep their slots; the map just can't be picked for new queues.
      await env.DB.batch([
        env.DB.prepare('DELETE FROM maps WHERE id = ?').bind(delMap[1]),
        env.DB.prepare(
          'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
        ).bind(me.id, 'delete_map', delMap[1], Date.now()),
      ]);
      return json({ok: true});
    }
    if (path === '/api/admin/maps' && req.method === 'PUT') {
      const b = await body<{id?: string; name: string; slots: {tag: string}[]}>(
        req,
      );
      const name = clean(b?.name, 40);
      const slots = (Array.isArray(b?.slots) ? b!.slots : [])
        .map(s => ({tag: clean(s?.tag, LIMITS.tagMax)}))
        .filter(s => s.tag)
        .slice(0, LIMITS.slotsMax);
      if (!name || !slots.length) return errorJson(400, 'bad_input');
      const id =
        clean(b?.id ?? '', 40) ||
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
      const now = Date.now();
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO maps (id, name, slots, sort, updated_at) VALUES (?, ?, ?, 100, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, slots = excluded.slots, updated_at = excluded.updated_at',
        ).bind(id, name, JSON.stringify(slots), now),
        env.DB.prepare(
          'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
        ).bind(me.id, 'map', JSON.stringify({id, name, slots}), now),
      ]);
      return json({id, name, slots});
    }
  }

  return errorJson(404, 'not_found');
}

async function mapList(env: Env): Promise<MapPreset[]> {
  const rows = await env.DB.prepare(
    'SELECT id, name, slots FROM maps ORDER BY sort, name',
  ).all<{id: string; name: string; slots: string}>();
  return rows.results.map(r => ({
    id: r.id,
    name: r.name,
    slots: JSON.parse(r.slots),
  }));
}

async function meInfo(env: Env, me: UserRow) {
  const [current, subs, accounts] = await Promise.all([
    env.DB.prepare(
      "SELECT q.id FROM queue_members m JOIN queues q ON q.id = m.queue_id WHERE m.user_id = ? AND q.status != 'closed' ORDER BY q.updated_at DESC LIMIT 1",
    )
      .bind(me.id)
      .first<{id: string}>(),
    env.DB.prepare(
      "SELECT s.queue_id AS id FROM subscriptions s JOIN queues q ON q.id = s.queue_id WHERE s.user_id = ? AND q.status != 'closed'",
    )
      .bind(me.id)
      .all<{id: string}>(),
    env.DB.prepare(
      "SELECT provider FROM accounts WHERE user_id = ? UNION SELECT 'discord' FROM discord_chars WHERE user_id = ?",
    )
      .bind(me.id, me.id)
      .all<{provider: string}>(),
  ]);
  return {
    userId: me.id,
    admin: me.role === 'admin',
    world: me.world,
    profile: profileOf(me),
    currentQueueId: current?.id ?? null,
    subscriptions: subs.results.map(r => r.id),
    linked: accounts.results.map(r => r.provider),
    providers: providers(env),
    overlayDownloadUrl: env.OVERLAY_DOWNLOAD_URL || null,
    discordBot: botReady(env),
  };
}

// ---------- /ws ----------

async function wsRoutes(
  env: Env,
  req: Request,
  path: string,
): Promise<Response> {
  if (req.headers.get('upgrade') !== 'websocket')
    return errorJson(426, 'expected_websocket');
  const me = await currentUser(env, req, {allowTicket: true});
  if (!me) return errorJson(401, 'signed_out');
  const viewer: Viewer = {
    userId: me.id,
    admin: me.role === 'admin',
    profile: profileOf(me),
  };
  const fwd = (stub: DurableObjectStub, extra: Record<string, string> = {}) => {
    const h = new Headers(req.headers);
    h.set('x-viewer', JSON.stringify(viewer));
    for (const [k, v] of Object.entries(extra)) h.set(k, v);
    return stub.fetch(new Request('https://do/ws', {headers: h}));
  };
  if (path === '/ws/lobby')
    return fwd(env.LOBBY.get(env.LOBBY.idFromName('lobby')));
  if (path === '/ws/inbox')
    return fwd(env.INBOX.get(env.INBOX.idFromName(me.id)));
  const m = path.match(/^\/ws\/queue\/([a-z0-9]{6,16})$/);
  if (m) {
    const queueId = m[1];
    const known = await env.DB.prepare('SELECT 1 AS x FROM queues WHERE id = ?')
      .bind(queueId)
      .first();
    if (!known) return errorJson(404, 'no_queue');
    const sub = await env.DB.prepare(
      'SELECT 1 AS x FROM subscriptions WHERE user_id = ? AND queue_id = ?',
    )
      .bind(me.id, queueId)
      .first();
    const client =
      new URL(req.url).searchParams.get('client') === 'overlay'
        ? 'overlay'
        : 'web';
    return fwd(env.QUEUE.get(env.QUEUE.idFromName(queueId)), {
      'x-subscriber': sub ? '1' : '0',
      'x-client': client,
    });
  }
  return errorJson(404, 'not_found');
}

async function sha256hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Problem reports with their pictures (newest first; ?since=<ms> for only newer ones). */
async function bugExport(env: Env, url: URL) {
  const since = Number(url.searchParams.get('since') ?? 0) || 0;
  const rows = await env.DB.prepare(
    'SELECT id, ign, created_at AS createdAt, kind, note, info, image FROM bug_reports WHERE created_at > ? ORDER BY created_at DESC LIMIT 50',
  )
    .bind(since)
    .all<{info: string}>();
  return rows.results.map(r => ({...r, info: JSON.parse(r.info)}));
}

/** A digit shape: 5-12 rows of '#'/'.', all the same width (2-12). */
function validShape(x: unknown): x is string[] {
  return (
    Array.isArray(x) &&
    x.length >= 5 &&
    x.length <= 12 &&
    x.every(
      r =>
        typeof r === 'string' &&
        /^[#.]{2,12}$/.test(r) &&
        r.length === (x[0] as string).length,
    )
  );
}

/**
 * Shapes to share: a shape counts once at least two different players sent one within 3 pixels of
 * it for the same digit, and nobody sent a near-identical shape for a different digit. A shape that
 * two different players reported wrong for a digit is dropped first, as if never sent (so a wrong
 * one can't keep blocking the right one either).
 */
export function trustedGlyphs(
  all: Array<{digit: string; shape: string; u: string}>,
  wrong: Array<{digit: string; shape: string; u: string}> = [],
): Record<string, string[][]> {
  const dist = (a: string, b: string) => {
    if (a.length !== b.length) return Infinity;
    let d = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
    return d;
  };
  const voided = (r: {digit: string; shape: string}) =>
    new Set(
      wrong
        .filter(w => w.digit === r.digit && dist(w.shape, r.shape) <= 3)
        .map(w => w.u),
    ).size >= 2;
  const rows = all.filter(r => !voided(r));
  const out: Record<string, string[][]> = {};
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(`${r.digit}|${r.shape}`)) continue;
    seen.add(`${r.digit}|${r.shape}`);
    const near = rows.filter(x => dist(x.shape, r.shape) <= 3);
    const users = new Set(near.filter(x => x.digit === r.digit).map(x => x.u));
    const clash = near.some(x => x.digit !== r.digit);
    if (users.size >= 2 && !clash)
      (out[r.digit] ??= []).push(r.shape.split('/'));
  }
  for (const d of Object.keys(out)) out[d] = out[d].slice(0, 8);
  return out;
}
